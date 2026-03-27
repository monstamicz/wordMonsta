import { LightningElement, wire, track } from 'lwc';
import { getSession, clearSession } from 'c/gameSession';
import SOUNDS     from '@salesforce/resourceUrl/sounds';
import { refreshApex } from '@salesforce/apex';

import getTopScoreEntries from '@salesforce/apex/mGame.getTopScoreEntries';
import getTotalWordEntries from '@salesforce/apex/mGame.getTotalWordEntries';
import getBestWordEntries from '@salesforce/apex/mGame.getBestWordEntries';
import submitLeaderboardEntry from '@salesforce/apex/mGame.submitLeaderboardEntry';
import getDictionaryContent from '@salesforce/apex/mGame.getDictionaryContent';
import getAvailableItems    from '@salesforce/apex/mGame.getAvailableItems';

import { RefreshEvent } from 'lightning/refresh';

// ─── Constants ───────────────────────────────────────────────────────────────

// Letter groups sum to exactly 1.0.
// Vowels are weighted heavier to ensure playable boards (target ~6 vowels per 16 tiles).
// Rare letters (J/X/Q/Z) are capped at max 2 per board in generateLetters.
const LETTER_GROUPS = [
    // Very common (42%) — key vowels repeated for higher weight, top consonants included.
    { chance: 0.42, letters: ['E','E','E','E','A','A','O','O','I','I','T','N','S','R'] },
    // Common (30%) — useful consonants + U weighted 2×.
    { chance: 0.30, letters: ['H','L','L','D','C','U','U','M','F','P'] },
    // Moderate (20%) — less frequent but word-friendly.
    { chance: 0.20, letters: ['G','W','Y','B','V','K'] },
    // Rare (4%) — high score letters, max 2 per board enforced in generateLetters.
    { chance: 0.04, letters: ['J','X','Q','Z'] },
    // Wildcard (4%) — balanced pool for surprise value.
    { chance: 0.04, letters: ['E','A','O','I','U','T','N','S','R','H','L','D','C','M','G','W','Y','B','F','P'] }
];

const TILE_CHANCES = {
    flame:     0.07,
    gem:       0.04,
    lightning: 0.025,
    chocolate: 0.03
};

const LETTER_SCORE_MAP = {
    A: 1, E: 1, I: 1, O: 1, U: 1,
    R: 1, T: 1, N: 1, S: 1,
    L: 2, C: 2, D: 2, M: 2, P: 2,
    G: 3, H: 3, B: 3, Y: 3, F: 3,
    W: 4, K: 4, V: 4, X: 4, J: 4,
    Q: 5, Z: 5
};

const TILE_TYPE_PRIORITY = { lightning: 0, chocolate: 1, gem: 2, flame: 3, normal: 4 };

const MEDALS = ['🏆 ', '🥈', '🥉', '4️⃣', '5️⃣'];

const ANIMATION_TYPES = ['floatX', 'floatY', 'floatXY', 'floatCircle'];

const audioCache = {
    start:    new Audio(`${SOUNDS}/start.mp3`),
    correct:  new Audio(`${SOUNDS}/correct.mp3`),
    wrong:    new Audio(`${SOUNDS}/wrong.mp3`),
    gameover: new Audio(`${SOUNDS}/gameover.mp3`),
    tick:     new Audio(`${SOUNDS}/tick.mp3`),
    scramble: new Audio(`${SOUNDS}/scramble.mp3`)
};

// ─── Helpers (module-level, no `this`) ───────────────────────────────────────

/** Pick a weighted-random letter from LETTER_GROUPS.
 *  Groups sum to 1.0 so the fallback is only a floating-point safety net. */
function chooseRandomLetter() {
    const r = Math.random();
    let cumulative = 0;
    for (const group of LETTER_GROUPS) {
        cumulative += group.chance;
        if (r <= cumulative) {
            return group.letters[Math.floor(Math.random() * group.letters.length)];
        }
    }
    // Floating-point safety fallback — pick from very common group
    const fallback = LETTER_GROUPS[0].letters;
    return fallback[Math.floor(Math.random() * fallback.length)];
}

/** Pick a weighted-random tile type. */
function chooseRandomTileType() {
    const rand = Math.random();
    let cum = 0;
    for (const [type, chance] of Object.entries(TILE_CHANCES)) {
        cum += chance;
        if (rand < cum) return type;
    }
    return 'normal';
}

/** Build a CSS class string for a tile type. */
function tileClassForType(type) {
    return type === 'normal' ? 'tile' : `tile ${type}`;
}

/** Fisher-Yates in-place shuffle. */
function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

const RARE_LETTERS = new Set(['J','X','Q','Z']);
const MAX_PER_RARE = 2;
const MODERATE_POOL = ['G','W','Y','B','V','K','H','L','D','C','M','F','P'];

/** Cap each rare letter (J/X/Q/Z) to a max of MAX_PER_RARE occurrences on the board.
 *  e.g. max 2 J's, max 2 X's, etc. Extras replaced with moderate letters. */
function capRareLetters(tiles) {
    const counts = {};
    tiles.forEach((t, i) => {
        if (!RARE_LETTERS.has(t.letter)) return;
        counts[t.letter] = counts[t.letter] || [];
        counts[t.letter].push(i);
    });
    Object.values(counts).forEach(indices => {
        if (indices.length <= MAX_PER_RARE) return;
        // Shuffle indices so we don't always keep the first occurrences
        for (let i = indices.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [indices[i], indices[j]] = [indices[j], indices[i]];
        }
        // Replace excess occurrences with a moderate letter
        indices.slice(MAX_PER_RARE).forEach(i => {
            tiles[i].letter = MODERATE_POOL[Math.floor(Math.random() * MODERATE_POOL.length)];
        });
    });
    return tiles;
}

/** Guarantee at least 3 vowels on the board.
 *  Replaces random normal tiles with vowels until the minimum is met. */
const VOWELS = new Set(['A','E','I','O','U']);
const VOWEL_POOL = ['E','E','E','A','A','O','O','I','I','U']; // weighted pool
const MIN_VOWELS = 3;

function ensureVowel(tiles) {
    const vowelCount = tiles.filter(t => VOWELS.has(t.letter)).length;
    if (vowelCount >= MIN_VOWELS) return tiles;

    // Collect non-vowel normal tiles as candidates for replacement
    const candidates = tiles.filter(t => t.type === 'normal' && !t.used && !VOWELS.has(t.letter));

    let needed = MIN_VOWELS - vowelCount;
    for (let i = 0; i < Math.min(needed, candidates.length); i++) {
        // Pick a random candidate (shuffle-style to avoid always picking first tiles)
        const idx = Math.floor(Math.random() * (candidates.length - i)) + i;
        [candidates[i], candidates[idx]] = [candidates[idx], candidates[i]];
        candidates[i].letter = VOWEL_POOL[Math.floor(Math.random() * VOWEL_POOL.length)];
    }
    return tiles;
}

// ─── Component ───────────────────────────────────────────────────────────────

export default class mGame extends LightningElement {
    @track letters = [];
    @track floatingWords = [];
    @track timeLeft = 120;
    @track isResetting = false;
    @track bestWord = '';
    @track bestWordScore = 0;
    @track isGuideVisible = false;
    @track wordCount = 0;
    @track showLeaderboards = true;
    @track gameOver = false;
    @track isGameStarted = false;
    @track isCurrentWordInvalid = false;
    @track showTimeFreeze    = false;
    @track availableItems    = [];
    @track selectedItemCodes = [];
    @track hoveredItemCode   = null;
    @track playerName = '';
    @track streakCount = 0;
    @track lastWordTier = '';

    // Player data is read from the shared gameSession module in connectedCallback
    playerId = '';

    currentWord = '';
    usedTileIds = [];
    lastSubmittedWord = '';
    lastScore = 0;
    lastWordScore = 0;
    uidCounter = 0;
    scrambling = false;
    holdTimeout     = null;
    activeItems     = [];
    _backspaceHeld = false;
    _lastSubmitTime = 0;
    _streakTimeout = null;
    invalidMessage = '';
    isChangelogVisible = false;
    showTimer = false;
    hasSubmittedFirstWord = false;
    _initialScrambleDone  = false;
    _usedLetters          = new Set(); // Encyclopedia: tracks all letters used
    _encyclopediaAwarded  = false;     // Encyclopedia: bonus awarded flag
    @track showEncyclopediaBonus = false; // visual notification
    _gauntletsActivations  = 0;           // Storm Gauntlets: times effect fired
    _frozenHeartActivations  = 0;         // Frozen Heart: times freeze extended
    _earringsActivations     = 0;         // Crystal Earrings: times repeat bonus fired
    _goldKnuckleTotalBonus   = 0;         // Gold Knuckle: total lightning bonus scored
    _rainbowGemActivations   = 0;         // Rainbow Gem: times all-colored-tile bonus fired
    _magicMirrorWords        = [];         // Magic Mirror: words that activated palindrome bonus
    _earringsBonusedWords    = new Set(); // Crystal Earrings: words that already got the bonus
    isFirstLoad = true;
    freezeTimeout = null;
    timerInterval = null;
    dictionarySet = new Set();
    dictionaryLoaded = false;
    wordsSpelledLog = [];

    @track topScores  = [];
    @track totalWords = [];
    @track bestWords  = [];

    topScoresResult;
    totalWordsResult;
    bestWordsResult;

    boundKeyPress;
    boundKeyUp;
    _leaderboardPollInterval  = null;
    _initialFocusDone = false;

    // ─── Wire handlers ───────────────────────────────────────────────────────

    @wire(getTopScoreEntries)
    wiredTopScores(result) {
        this.topScoresResult = result;
        if (result.data) this.topScores = this._addMedals(result.data, 'green');
        else if (result.error) console.error('Top Scores load error', result.error);
    }

    @wire(getTotalWordEntries)
    wiredTotalWords(result) {
        this.totalWordsResult = result;
        if (result.data) this.totalWords = this._addMedals(result.data, 'blue');
        else if (result.error) console.error('Total Words load error', result.error);
    }

    @wire(getBestWordEntries)
    wiredBestWords(result) {
        this.bestWordsResult = result;
        if (result.data) this.bestWords = this._addMedals(result.data, 'red');
        else if (result.error) console.error('Best Words load error', result.error);
    }

    // ─── Lifecycle ───────────────────────────────────────────────────────────

    connectedCallback() {
        // Set browser tab title and favicon — remove all existing icons first
        document.title = 'Word Monsta';
        document.querySelectorAll("link[rel*='icon']").forEach(el => el.remove());
        const favicon = document.createElement('link');
        favicon.rel  = 'icon';
        favicon.type = 'image/svg+xml';
        favicon.href = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🎮</text></svg>";
        document.head.appendChild(favicon);

        // Read player data from shared session store — reliable regardless of mount timing
        const session = getSession();
        if (session.playerName) {
            this.playerName = session.playerName;
        }
        if (session.playerId) {
            this.playerId = session.playerId;
        }
        // Dictionary is highest priority — fires immediately
        this._loadDictionary();
        // Items and leaderboard delayed so dictionary Apex call gets priority slot
        setTimeout(() => this._loadItems(), 600);
        this.gameOver = false;
        this.isGameStarted = false;

        this.boundKeyPress    = this._handleKeyPress.bind(this);
        this.boundKeyUp       = this._handleKeyUp.bind(this);
        this.boundBlockDevtools = this._blockDevtools.bind(this);
        window.addEventListener('keydown', this.boundKeyPress);
        window.addEventListener('keyup',   this.boundKeyUp);
        window.addEventListener('keydown', this.boundBlockDevtools);

        requestAnimationFrame(() => {
            this.generateLetters();
            this.generateFloatingWords();
        });

        // Trigger an immediate refresh to force fresh data as soon as wires resolve
        // (wire cache may serve stale data on first load)
        // Delay leaderboard refresh until after dictionary loads
        setTimeout(() => {
            if (this.dictionaryLoaded) {
                this._refreshAllLeaderboards();
            } else {
                // Dictionary still loading — wait a bit more
                setTimeout(() => this._refreshAllLeaderboards(), 1500);
            }
        }, 2000);

        // Then poll every 5 seconds to keep it live
        this._leaderboardPollInterval = setInterval(
            () => this._refreshAllLeaderboards(),
            5000
        );
    }

    disconnectedCallback() {
        window.removeEventListener('keydown', this.boundKeyPress);
        window.removeEventListener('keyup',   this.boundKeyUp);
        window.removeEventListener('keydown', this.boundBlockDevtools);
        clearInterval(this.timerInterval);
        clearInterval(this._leaderboardPollInterval);
        clearTimeout(this.freezeTimeout);
        clearTimeout(this._streakTimeout);
        this._hideIceCracks();
    }

    renderedCallback() {
        // No input hydration needed — playerName is displayed via a span.
        // _initialFocusDone flag kept for leaderboard focus restoration.
        if (!this._initialFocusDone && !this.isGameStarted && !this.gameOver) {
            this._initialFocusDone = true;
        }
    }

    _restoreFocus() {
        // Player name is now a span — nothing to focus pre-game.
    }

    // ─── Getters ─────────────────────────────────────────────────────────────

    get selectedTiles() {
        if (!this.isGameStarted) {
            return 'START'.split('').map((ch, i) => ({
                id: `start-char-${i}`,
                letter: ch,
                cssClass: 'tile start-tile',
                isDisabled: false
            }));
        }

        if (this.gameOver) {
            return 'GAMEOVER'.split('').map((ch, i) => ({
                id: `gameover-char-${i}`,
                letter: ch,
                cssClass: 'tile game-over-tile',
                isDisabled: false
            }));
        }

        const stateClass = this.isCurrentWordInvalid ? 'disabled-selected' : 'selected';

        return this.usedTileIds.map(id => {
            const tile = this.letters.find(t => t.id === id);
            if (!tile) return null;

            // Strip any previously applied state classes cleanly (order-safe)
            const baseClass = tile.cssClass
                .replace(/\bdisabled-selected\b/g, '')
                .replace(/\bselected\b/g, '')
                .replace(/\s+/g, ' ')
                .trim();

            return {
                ...tile,
                cssClass: `${baseClass} ${stateClass}`,

            };
        }).filter(Boolean);
    }

    get computedLetters() {
        const disabled = !this.isGameStarted || this.scrambling || this.gameOver;
        return this.letters.map(tile => ({
            ...tile,
            isDisabled: disabled || tile.used
        }));
    }

    get isBackspaceDisabled() {
        return !this.isGameStarted || this.currentWord.length === 0 || this.gameOver;
    }

    get isScrambleDisabled() {
        return !this.isGameStarted || this.usedTileIds.length > 0 || this.gameOver;
    }

    get isSubmitDisabled() {
        return !this.isGameStarted || this.currentWord.length < 3 || this.gameOver;
    }

    get formattedTime() {
        return this.timeLeft.toString();
    }

    get timerClass() {
        if (this.showTimeFreeze) return 'timer-overlay timer-freeze';
        if (this.timeLeft <= 15)  return 'timer-overlay timer-warning';
        return 'timer-overlay';
    }

    get timerProgressStyle() {
        // SVG circle: r=44, circumference = 2πr ≈ 276.46
        // stroke-dashoffset depletes from 0 (full) to circumference (empty)
        const circumference = 276.46;
        const pct = Math.max(0, this.timeLeft / 120);
        const offset = circumference * (1 - pct);
        return `stroke-dashoffset:${offset}`;
    }

    get timerProgressClass() {
        // stroke color class on the SVG circle element
        if (this.showTimeFreeze) return 'timer-ring timer-ring--freeze';
        if (this.timeLeft <= 15) return 'timer-ring timer-ring--danger';
        if (this.timeLeft <= 40) return 'timer-ring timer-ring--warning';
        return 'timer-ring';
    }

    get freezeClass() {
        if (!this.showTimeFreeze) return 'mGame-container';
        const extended = this.activeItems.includes('frozen_heart') ? ' freeze-active--extended' : '';
        return `mGame-container freeze-active${extended}`;
    }

    // Map item codes to their theme colors
    _itemColor(code) {
        const map = {
            frozen_heart:    '#00d4ff',
            magic_mirror:    '#f472b6',
            gold_knuckle:    '#f59e0b',
            storm_gauntlets: '#94a3b8',
            rainbow_gem:     'rainbow',
            encyclopedia:    '#ef4444',
            pocket_watch:    '#f97316'
        };
        return map[code] || null;
    }

    get itemsForDisplay() {
        return this.availableItems.map(item => {
            const color     = this._itemColor(item.Code__c);
            const selected  = this.selectedItemCodes.includes(item.Code__c);
            const isRainbow = color === 'rainbow';
            const nameStyle = isRainbow ? 'background:linear-gradient(90deg,#f87171,#fb923c,#facc15,#4ade80,#60a5fa,#a78bfa);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;' : (color ? `color:${color};` : '');
            const cardStyle = (selected && color && !isRainbow)
                ? `border-color:${color};box-shadow:0 0 0 1px ${color},0 0 12px ${color}44;`
                : '';
            const tooltipStyle = (color && !isRainbow)
                ? `border-color:${color};box-shadow:0 4px 16px ${color}33;`
                : '';
            return {
                ...item,
                isSelected: selected,
                isRainbow,
                nameStyle,
                cardStyle,
                tooltipStyle,
                tooltipClass:     isRainbow ? 'item-tooltip item-tooltip--rainbow' : 'item-tooltip',
                tooltipNameClass: isRainbow ? 'item-tooltip-name item-tooltip-name--rainbow' : 'item-tooltip-name',
                cssClass: [
                    'item-card',
                    `item-card--${item.Code__c}`,
                    selected ? 'item-card--selected' : '',
                    this.selectedItemCodes.length >= 2 && !selected ? 'item-card--disabled' : ''
                ].filter(Boolean).join(' '),
                isHovered: this.hoveredItemCode === item.Code__c
            };
        });
    }

    get selectedCount() {
        return this.selectedItemCodes.length;
    }

    get canConfirmItems() {
        return this.selectedItemCodes.length === 2;
    }

    get cannotConfirmItems() {
        return !this.canConfirmItems;
    }

    get activeItemsForDisplay() {
        if (!this.isGameStarted || !this.activeItems || !this.activeItems.length) return [];
        const ALL_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
        return this.activeItems.map(code => {
            const item = this.availableItems.find(i => i.Code__c === code);
            if (!item) return null;
            const base = { ...item }; // imageUrl already set from _loadItems
            const color = this._itemColor(code);
            base.blockClass  = `active-item-block active-item-block--${code}`;
            const isRainbowItem = color === 'rainbow';
            base.nameStyle  = isRainbowItem ? 'background:linear-gradient(90deg,#f87171,#fb923c,#facc15,#4ade80,#60a5fa,#a78bfa);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;' : (color ? `color:${color};` : '');
            base.blockStyle = isRainbowItem ? '' : (color
                ? `border-color:${color};box-shadow:0 0 0 1px ${color},0 0 12px ${color}44;`
                : '');

            if (code === 'encyclopedia') {
                base.isEncyclopedia       = true;
                base.encyclopediaComplete = ALL_LETTERS.every(l => this._usedLetters.has(l));
                base.encyclopediaLetters  = ALL_LETTERS.map(l => ({
                    letter: l,
                    key:    `enc-${l}`,
                    cls:    this._usedLetters.has(l) ? 'enc-letter enc-letter--used' : 'enc-letter'
                }));
            }

            if (code === 'storm_gauntlets') {
                base.isGauntlets       = true;
                base.gauntletsCount    = this._gauntletsActivations;
            }

            if (code === 'frozen_heart') {
                base.isFrozenHeart     = true;
                base.frozenHeartCount  = this._frozenHeartActivations;
            }

            if (code === 'magic_mirror') {
                base.isMagicMirror       = true;
                base.magicMirrorCount    = this._magicMirrorWords.length;
                base.magicMirrorWords    = this._magicMirrorWords.join(', ') || '—';
                base.hasMagicMirrorWords = this._magicMirrorWords.length > 0;
            }

            if (code === 'rainbow_gem') {
                base.isRainbowGem       = true;
                base.rainbowGemCount    = this._rainbowGemActivations;
            }

            if (code === 'gold_knuckle') {
                base.isGoldKnuckle       = true;
                // Current highest lightning counter on the grid
                const lightningTiles = this.letters.filter(t => t.type === 'lightning');
                base.goldKnuckleCharge   = lightningTiles.length > 0
                    ? Math.max(...lightningTiles.map(t => t.counter || 0))
                    : 0;
                base.goldKnuckleTotal    = this._goldKnuckleTotalBonus;
            }

            if (code === 'crystal_earrings') {
                base.isEarrings       = true;
                base.earringsCount    = this._earringsActivations;
                base.earringsWords    = [...this._earringsBonusedWords].join(', ') || '—';
                base.hasEarringsWords = this._earringsBonusedWords.size > 0;
            }

            return base;
        }).filter(Boolean);
    }

    get confirmBtnClass() {
        return this.canConfirmItems ? 'item-confirm-btn' : 'item-confirm-btn item-confirm-btn--disabled';
    }

    get hoveredItem() {
        return this.availableItems.find(i => i.Code__c === this.hoveredItemCode) || null;
    }

    get statsBarClass() {
        return this.isGameStarted ? 'stats-bar' : 'stats-bar stats-bar--hidden';
    }

    get scorePreviewClass() {
        const len = this.usedTileIds.length;
        const hide = !this.isGameStarted || !len || this.isCurrentWordInvalid || this.gameOver;
        const base = hide ? 'score-preview hidden' : 'score-preview';
        if (!hide) {
            if (len >= 8) return 'score-preview legendary';
            if (len >= 7) return 'score-preview epic';
            if (len >= 6) return 'score-preview great';
            if (len >= 5) return 'score-preview good';
        }
        return base;
    }

    get showScorePreview() {
        return this.isGameStarted && !this.gameOver && this.usedTileIds.length > 0;
    }

    get scorePreviewText() {
        if (!this.usedTileIds.length || this.isCurrentWordInvalid) return '';
        const score = this._calculateScore(this.usedTileIds);
        const len   = this.usedTileIds.length;
        let tier = '';
        if (len >= 8)      tier = ' ✦ LEGENDARY';
        else if (len >= 7) tier = ' ✦ EPIC';
        else if (len >= 6) tier = ' ✦ GREAT';
        else if (len >= 5) tier = ' ✦ GOOD';
        return `~${score}pts${tier}`;
    }



    // ─── Public event handlers (bound in template) ───────────────────────────


    handleLetterClick(event) {
        if (this.scrambling) return;

        const id   = parseInt(event.currentTarget.dataset.id, 10);
        const tile = this.letters.find(t => t.id === id);
        if (!tile || tile.used) return;

        tile.used = true;
        this.usedTileIds.push(id);
        this.currentWord += tile.letter;
        this._checkCurrentWordValidity();
    }

    handleSelectedClick(event) {
        if (!this.isGameStarted) {
            this.handleItemConfirm();
            return;
        }

        if (this.gameOver) {
            this._resetGame();
            return;
        }

        if (!event?.currentTarget) return;
        const index      = parseInt(event.currentTarget.dataset.index, 10);
        const removedIds = this.usedTileIds.slice(index);

        removedIds.forEach(id => {
            const tile = this.letters.find(t => t.id === id);
            if (tile) tile.used = false;
        });

        this.usedTileIds  = this.usedTileIds.slice(0, index);
        this.currentWord  = this.usedTileIds
            .map(id => this.letters.find(t => t.id === id)?.letter || '')
            .join('');
        this._checkCurrentWordValidity();
    }

    handleBackspace() {
        if (!this.usedTileIds.length) return;
        this.usedTileIds.forEach(id => {
            const tile = this.letters.find(t => t.id === id);
            if (tile) tile.used = false;
        });
        this.usedTileIds = [];
        this.currentWord = '';
        this._checkCurrentWordValidity();
    }

    handleShortBackspace() {
        const lastId = this.usedTileIds.pop();
        const tile   = this.letters.find(t => t.id === lastId);
        if (tile) tile.used = false;
        this.currentWord = this.currentWord.slice(0, -1);
        this._checkCurrentWordValidity();
    }

    handleScramble(skipPenalty = false) {
        this._playAudio('scramble');
        this.scrambling = true;

        if (this.usedTileIds.length > 0) return;

        if (!skipPenalty) {
            this.lastScore = Math.max(0, this.lastScore - 15);
        }

        this.currentWord = '';
        this.usedTileIds = [];

        // Capture the plan synchronously before any async work.
        // Chocolate tiles never spin.
        // After first word submitted: colored tiles (flame/gem/lightning) are also
        // excluded from spinning — their letter is permanently fixed.
        const LOCKED_TYPES = new Set(['chocolate']);
        // Lock colored tiles only after the initial scramble has completed.
        // isGameStarted is true BEFORE the initial scramble, so we use
        // _initialScrambleDone which flips to true when the first spin finishes.
        if (this._initialScrambleDone) {
            LOCKED_TYPES.add('flame');
            LOCKED_TYPES.add('gem');
            LOCKED_TYPES.add('lightning');
        }

        const plan = this.letters
            .filter(t => !LOCKED_TYPES.has(t.type))
            .map(t => ({
                id:            t.id,
                finalLetter:   chooseRandomLetter(),
                originalType:  t.type,
                originalClass: tileClassForType(t.type)
            }));
        const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        const spins    = 10;
        const interval = 40;
        let   count    = 0;

        // Single interval drives all tiles in lockstep.
        // Each tick re-fetches every tile by ID from this.letters so mutations
        // always hit the current live LWC Proxy — no stale captured references.
        const spinInterval = setInterval(() => {
            count++;
            const isFinal = count >= spins;

            plan.forEach(({ id, finalLetter }) => {
                const tile = this.letters.find(t => t.id === id);
                if (!tile) return;
                tile.letter = isFinal
                    ? finalLetter
                    : alphabet[Math.floor(Math.random() * alphabet.length)];
            });

            if (isFinal) {
                clearInterval(spinInterval);

                // Integrity guard: verify no colored tile lost its type during
                // the spin (can happen if LWC re-rendered mid-interval and the
                // find() briefly returned a stale or re-proxied object).
                // Re-apply type/cssClass from the pre-spin snapshot if needed.
                plan.forEach(({ id, originalType, originalClass }) => {
                    if (!originalType || originalType === 'normal') return;
                    const tile = this.letters.find(t => t.id === id);
                    if (tile && tile.type !== originalType) {
                        tile.type     = originalType;
                        tile.cssClass = originalClass;
                    }
                });

                ensureVowel(this.letters);
                capRareLetters(this.letters);
                this.scrambling = false;
                // Mark initial scramble done so subsequent scrambles lock colored tiles
                if (!this._initialScrambleDone) this._initialScrambleDone = true;
                this._checkCurrentWordValidity();
            }
        }, interval);
    }

    handleSubmit() {
        if (!this.dictionaryLoaded) {
            this.invalidMessage = 'Loading dictionary...';
            setTimeout(() => { this.invalidMessage = ''; }, 2000);
            return;
        }
        this._validateWord(this.currentWord).then(isValid => {
            if (isValid) {
                if (!this.hasSubmittedFirstWord) {
                    this.hasSubmittedFirstWord = true;
                }

                this.lastSubmittedWord = this.currentWord;
                this.wordCount += 1;
                this.wordsSpelledLog.push(this.currentWord);

                const score = this._calculateScore(this.usedTileIds);
                this.lastWordScore = score;

                // Rainbow Gem: double word score if every tile used is a colored tile
                let finalScore = score;
                if (this.activeItems.includes('rainbow_gem')) {
                    const usedTileTypes = this.usedTileIds
                        .map(id => this.letters.find(t => t.id === id))
                        .filter(Boolean);
                    const allColored = usedTileTypes.length > 0 &&
                        usedTileTypes.every(t => t.type !== 'normal');
                    if (allColored) {
                        finalScore = score * 2;
                        this._rainbowGemActivations++;
                    }
                }
                // Magic Mirror: double score if the reversed word is also a valid dictionary word
                if (this.activeItems.includes('magic_mirror')) {
                    const reversed = this.currentWord.toLowerCase().split('').reverse().join('');
                    if (reversed !== this.currentWord.toLowerCase() &&
                        this.dictionarySet.has(reversed)) {
                        finalScore = finalScore * 2;
                        this._magicMirrorWords.push(
                            this.currentWord.toUpperCase() + ' → ' + reversed.toUpperCase()
                        );
                    }
                }

                this.lastScore += finalScore;

                // Streak: consecutive words within 5 seconds
                const now = Date.now();
                if (now - this._lastSubmitTime <= 5000) {
                    this.streakCount += 1;
                } else {
                    this.streakCount = 1;
                }
                this._lastSubmitTime = now;

                // Reset streak after 5s of inactivity
                clearTimeout(this._streakTimeout);
                this._streakTimeout = setTimeout(() => {
                    this.streakCount = 0;
                }, 5000);

                const usedTiles     = this.usedTileIds.map(id => this.letters.find(t => t.id === id));
                const hasGemTile    = usedTiles.some(t => t?.type === 'gem');
                const lightningTile = usedTiles.find(t => t?.type === 'lightning');

                if (hasGemTile) this.pauseTimer(10);

                // Lightning tile: add counter value as flat bonus to total score
                if (lightningTile) {
                    const lightningBonus = lightningTile.counter || 1;
                    this.lastScore += lightningBonus;
                    if (this.activeItems.includes('gold_knuckle')) {
                        this._goldKnuckleTotalBonus += lightningBonus;
                    }
                }

                // Increment counter on all lightning tiles NOT used in this word
                // Default: starts at 2, increments by 2, max 10
                // gold_knuckle: starts at 3, increments by 3, max 15
                const isGoldKnuckle = this.activeItems.includes('gold_knuckle');
                const counterStep   = isGoldKnuckle ? 3 : 2;
                const counterMax    = isGoldKnuckle ? 15 : 10;
                this.letters.forEach(t => {
                    if (t.type === 'lightning' && !t.used && t.counter < counterMax) {
                        t.counter = Math.min(t.counter + counterStep, counterMax);
                    }
                });

                if (score > this.bestWordScore) {
                    this.bestWord      = this.currentWord;
                    this.bestWordScore = score;
                }

                // Storm Gauntlets: adds +1s to timer for words 4+ letters
                if (this.activeItems.includes('storm_gauntlets') && this.currentWord.length >= 4) {
                    this.timeLeft = Math.min(this.timeLeft + 1, 999);
                    this._gauntletsActivations++;
                }

                // Crystal Earrings: +5 bonus the 2nd time a word is spelled (once per word per game)
                // NOTE: check is done AFTER wordsSpelledLog.push, so prevCount includes current submission
                if (this.activeItems.includes('crystal_earrings')) {
                    const word = this.currentWord.toLowerCase();
                    const timesSpelled = this.wordsSpelledLog.filter(w => w.toLowerCase() === word).length;
                    // timesSpelled === 2 means this is exactly the 2nd spelling
                    if (timesSpelled === 2 && !this._earringsBonusedWords.has(word)) {
                        this.lastScore += word.length; // +1 per letter
                        this._earringsActivations++;
                        this._earringsBonusedWords.add(word);
                    }
                }

                // Encyclopedia: track all letters used in submitted word
                if (this.activeItems.includes('encyclopedia') && !this._encyclopediaAwarded) {
                    [...this.currentWord].forEach(ch => this._usedLetters.add(ch.toUpperCase()));
                    const allLetters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
                    if ([...allLetters].every(l => this._usedLetters.has(l))) {
                        this._encyclopediaAwarded = true;
                        this.lastScore += 25;
                        this.showEncyclopediaBonus = true;
                        setTimeout(() => { this.showEncyclopediaBonus = false; }, 4000);
                    }
                }

                this._addFloatingWord(this.currentWord);
                this._playAudio('correct');

                this.currentWord = '';

                this._resetUsedTiles();
            } else {
                this.invalidMessage = 'Invalid word';
                this._playAudio('wrong');
                this._shakeBuilder();
                setTimeout(() => { this.invalidMessage = ''; }, 3000);
            }
        });
    }

    handleWordClick(event) {
        console.log(`Clicked word: ${event.target.textContent}`);
    }

    startBackspaceHold() {
        this.holdTimeout = setTimeout(() => { this.handleBackspace(); }, 500);
        this._checkCurrentWordValidity();
    }

    handleLogout() {
        clearSession();
        this.dispatchEvent(new CustomEvent('logout'));
    }

    handleItemClick(event) {
        const code = event.currentTarget.dataset.code;
        if (!code) return;
        const idx = this.selectedItemCodes.indexOf(code);
        if (idx > -1) {
            // Deselect
            this.selectedItemCodes = this.selectedItemCodes.filter(c => c !== code);
        } else if (this.selectedItemCodes.length < 2) {
            // Select
            this.selectedItemCodes = [...this.selectedItemCodes, code];
        }
    }

    handleItemMouseEnter(event) {
        this.hoveredItemCode = event.currentTarget.dataset.code;
    }

    handleItemMouseLeave() {
        this.hoveredItemCode = null;
    }

    handleImgError(event) {
        // Fallback if item image fails to load
        event.target.style.display = 'none';
    }

    handleItemConfirm() {
        // If items are available, require 2 selections before starting
        if (this.availableItems.length > 0 && !this.canConfirmItems) return;
        // Store selected item codes
        this.activeItems = [...this.selectedItemCodes];
        this._startGame();
    }

    showGuide()      { this.isGuideVisible = true; }
    hideGuide()      { this.isGuideVisible = false; }
    showChangelog()  { this.isChangelogVisible = true; }
    hideChangelog()  { this.isChangelogVisible = false; }
    disableContextMenu(event) { event.preventDefault(); }

    _blockDevtools(event) {
        // Block F12, Ctrl+Shift+I/J/C/U, Ctrl+U
        const key = event.key;
        const ctrl = event.ctrlKey || event.metaKey;
        const shift = event.shiftKey;

        if (
            key === 'F12' ||
            (ctrl && shift && ['I','i','J','j','C','c'].includes(key)) ||
            (ctrl && ['U','u'].includes(key))
        ) {
            event.preventDefault();
            event.stopPropagation();
        }
    }

    // ─── Timer ───────────────────────────────────────────────────────────────

    startTimer() {
        clearInterval(this.timerInterval);

        this.timerInterval = setInterval(() => {
            if (this.timeLeft <= 0) {
                clearInterval(this.timerInterval);
                // Word count bonus: +1pt per correct word submitted
                const wordBonus = this.wordCount;
                this.lastScore += wordBonus;

                this.gameOver = true;
                this._playAudio('gameover');
                console.log(
                    `%c🎮 Game Over — Words spelled (${this.wordsSpelledLog.length}):`,
                    'font-weight:bold; color:#ff4c4c;',
                    '\n' + (this.wordsSpelledLog.length
                        ? this.wordsSpelledLog.map((w, i) => `  ${i + 1}. ${w}`).join('\n')
                        : '  (none)')
                );
                console.log(`%c+${wordBonus}pts word count bonus applied`, 'color:#4CAF50;');
                this._submitAndRefreshLeaderboard();
                return;
            }
            if (this.timeLeft <= 15) this._playAudio('tick');
            this.timeLeft -= 1;
        }, 1000);
    }

    pauseTimer(seconds) {
        // Frozen Heart item: extend freeze duration from 10s to 15s
        const isFrozenHeart = this.activeItems.includes('frozen_heart');
        const duration = isFrozenHeart ? 15 : seconds;
        if (isFrozenHeart) this._frozenHeartActivations++;
        clearInterval(this.timerInterval);
        this.showTimeFreeze = true;
        this._showIceCracks(duration);

        if (this.freezeTimeout) {
            clearTimeout(this.freezeTimeout);
        }

        this.freezeTimeout = setTimeout(() => {
            this.showTimeFreeze = false;
            this._hideIceCracks();
            this.startTimer();
            this.freezeTimeout = null;
        }, duration * 1000);
    }

    _arcFlash() {
        const el = document.createElement('div');
        el.style.cssText = `
            position: fixed;
            inset: 0;
            pointer-events: none;
            z-index: 50;
            background: radial-gradient(
                ellipse at 50% 50%,
                rgba(255,255,180,0.55) 0%,
                rgba(255,220,0,0.30) 30%,
                rgba(255,180,0,0.10) 60%,
                rgba(0,0,0,0) 100%
            );
            animation: arcFlashAnim 600ms ease-out forwards;
        `;

        const styleId = 'mGame-arc-flash-style';
        if (!document.getElementById(styleId)) {
            const s = document.createElement('style');
            s.id = styleId;
            s.textContent = `
                @keyframes arcFlashAnim {
                    0%   { opacity: 0; }
                    8%   { opacity: 1; }
                    30%  { opacity: 0.6; }
                    100% { opacity: 0; }
                }
            `;
            document.head.appendChild(s);
        }

        const container = this.template.querySelector('.mGame-container');
        if (container) {
            container.appendChild(el);
            setTimeout(() => el.remove(), 650);
        }
    }

    _showIceCracks(seconds) {
        this._hideIceCracks();

        const el = document.createElement('div');
        el.className = 'ice-glow-overlay';

        // Animation: fade in over 2s, hold, fade out over final 3s
        // Total duration matches freeze timer exactly
        const totalMs = seconds * 1000;
        const fadeIn  = 2;
        const fadeOut = 3;
        const hold    = seconds - fadeIn - fadeOut;

        el.style.cssText = `
            position: fixed;
            inset: 0;
            pointer-events: none;
            z-index: 2;
            background: radial-gradient(
                ellipse at 50% 50%,
                rgba(0, 220, 255, 0.22) 0%,
                rgba(0, 160, 255, 0.14) 35%,
                rgba(0, 80, 200, 0.08) 65%,
                rgba(0, 0, 0, 0) 100%
            );
            box-shadow: inset 0 0 120px rgba(0, 200, 255, 0.18);
            animation: iceGlowAnim ${totalMs}ms ease-in-out forwards;
        `;

        // Inject keyframe scoped to this duration into document head
        const styleId = 'mGame-ice-glow-style';
        let styleEl = document.getElementById(styleId);
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = styleId;
            document.head.appendChild(styleEl);
        }
        const fadeInPct  = Math.round((fadeIn  / seconds) * 100);
        const fadeOutPct = Math.round(((seconds - fadeOut) / seconds) * 100);
        styleEl.textContent = `
            @keyframes iceGlowAnim {
                0%            { opacity: 0; }
                ${fadeInPct}% { opacity: 1; }
                ${fadeOutPct}%{ opacity: 1; }
                100%          { opacity: 0; }
            }
        `;

        const container = this.template.querySelector('.mGame-container');
        if (container) {
            container.appendChild(el);
            this._iceCrackEl = el;
        }
    }

    _hideIceCracks() {
        if (this._iceCrackEl) {
            this._iceCrackEl.remove();
            this._iceCrackEl = null;
        }
        const styleEl = document.getElementById('mGame-ice-glow-style');
        if (styleEl) styleEl.remove();
    }



    // ─── Letter / tile generation ─────────────────────────────────────────────

    generateLetters() {
        const createTile = (type) => ({
            id: this.uidCounter++,
            letter: chooseRandomLetter(),
            type,
            used: false,
            cssClass: tileClassForType(type),
            counter: type === 'lightning' ? (this.activeItems.includes('gold_knuckle') ? 3 : 2) : 0
        });

        let tiles;

        if (this.isFirstLoad) {
            // Flame fixed at index 0 (row 1 left), gem fixed at index 3 (row 1 right).
            // The 14 normal tiles are shuffled into the remaining 14 positions.
            const normals = shuffle(Array.from({ length: 14 }, () => createTile('normal')));
            tiles = [
                createTile('flame'), // index 0 — row 1 leftmost
                normals[0],
                normals[1],
                createTile('gem'),   // index 3 — row 1 rightmost
                ...normals.slice(2)  // indices 4-15
            ];
            this.isFirstLoad = false;
        } else {
            tiles = Array.from({ length: 16 }, () => createTile(chooseRandomTileType()));
            tiles = shuffle(tiles);
        }

        ensureVowel(tiles);
        capRareLetters(tiles);
        this.letters = tiles;
    }

    generateFloatingWords() {
        const words = [
            'aurora',       // A
            'bioluminescent', // B
            'chrysalis',    // C
            'duskfall',     // D
            'ephemeral',    // E
            'fugacious',    // F
            'gossamer',     // G
            'halcyon',      // H
            'iridescent',   // I
            'juxtapose',    // J
            'kinesthesia',  // K
            'labyrinth',    // L
            'maelstrom',    // M
            'nocturnal',    // N
            'obsidian',     // O
            'phosphene',    // P
            'quixotic',     // Q
            'resplendent',  // R
            'solstice',     // S
            'twilight',     // T
            'umbra',        // U
            'vermillion',   // V
            'wanderlust',   // W
            'xenolith',     // X
            'yesteryear',   // Y
            'zephyr'        // Z
        ];

        this.floatingWords = Array.from({ length: 25 }, (_, i) => {
            const text      = words[Math.floor(Math.random() * words.length)];
            const top       = Math.random() * 100;
            const left      = Math.random() * 100;
            const delay     = Math.random() * 10;
            const duration  = 10 + Math.random() * 10;
            const animation = ANIMATION_TYPES[Math.floor(Math.random() * ANIMATION_TYPES.length)];

            return {
                id: i,
                text,
                computedClass: `floating-word ${animation}`,
                style: `top:${top}vh; left:${left}vw; animation-delay:${delay}s; animation-duration:${duration}s;`
            };
        });
    }

    // ─── Private helpers ─────────────────────────────────────────────────────

    _addMedals(entries, scoreType = 'green') {
        const filledEntries = entries ? [...entries] : [];

        while (filledEntries.length < 5) {
            filledEntries.push({
                Player_Name__c:     filledEntries.length === 0 ? 'Loading...' : '—',
                Total_Score__c:     '—',
                Total_Words__c:     '—',
                Best_Word__c:       '—',
                Best_Word_Score__c: '—',
                isPlaceholder: true
            });
        }

        return filledEntries.map((entry, index) => ({
            ...entry,
            // Resolve display name: formula field first, then relationship, then fallback
            Player_Name__c: entry.Player_Name__c
                || (entry.Player__r && entry.Player__r.Name)
                || entry.Player_Name__c
                || '—',
            medal:         MEDALS[index] || '',
            rank:          index + 1,
            entryCssClass: index < 3 ? `entries rank-${index + 1}` : 'entries',
            scoreCssClass: index < 3 ? `lb-score lb-score--${scoreType}` : 'lb-score lb-score--grey'
        }));
    }

    // Keep public alias for backward compat if anything outside calls it
    addMedals(entries) { return this._addMedals(entries); }

    _loadItems(attempt = 1) {
        getAvailableItems()
            .then(data => {
                this.availableItems = data.map(item => ({
                    ...item,
                    // ImageUrl built server-side — works on public Experience Cloud sites
                    imageUrl:   item.ImageUrl || item.imageUrl || '',
                    isSelected: false,
                    cssClass:   'item-card'
                }));
            })
            .catch(err => {
                console.error('Items load error (attempt ' + attempt + '):', err);
                if (attempt < 3) {
                    setTimeout(() => this._loadItems(attempt + 1), attempt * 1000);
                }
            });
    }

    _refreshAllLeaderboards() {
        if (this.topScoresResult)   refreshApex(this.topScoresResult);
        if (this.totalWordsResult)  refreshApex(this.totalWordsResult);
        if (this.bestWordsResult)   refreshApex(this.bestWordsResult);
    }

    _startGame() {
        if (this.isGameStarted || this.gameOver) return;

        if (!this.playerName?.trim()) {
            this.playerName = 'Anonymous';
        }

        this.isGameStarted  = true;
        this.showTimer      = true;
        this.floatingWords  = [];
        this.wordsSpelledLog     = [];
        this.streakCount         = 0;
        this._lastSubmitTime     = 0;
        this._usedLetters         = new Set();
        this._encyclopediaAwarded = false;
        this._gauntletsActivations  = 0;
        this._frozenHeartActivations = 0;
        this._earringsActivations    = 0;
        this._earringsBonusedWords   = new Set();
        this._goldKnuckleTotalBonus  = 0;
        this._rainbowGemActivations = 0;
        this._magicMirrorWords      = [];
        clearTimeout(this._streakTimeout);
        // Pocket Watch item: start with 135s instead of default 120s
        this.timeLeft = this.activeItems.includes('pocket_watch') ? 135 : 120;
        this._resetUsedTiles();
        this._playAudio('start');

        setTimeout(() => {
            this.handleScramble(true);
            this.startTimer();
        }, 100);
    }

    // Public aliases used by key handler
    startGameFromEnter()  { this.handleItemConfirm(); }
    resetGameFromEnter()  { if (this.gameOver) this._resetGame(); }

    _resetGame() {
        this.isResetting = true;

        setTimeout(() => {
            this.isFirstLoad        = true;
            this.isGameStarted      = false;
            this.showTimer          = false;
            this.gameOver           = false;
            this.timeLeft           = 120;
            this.currentWord        = '';
            this.usedTileIds        = [];
            this.lastSubmittedWord  = '';
            this.lastScore          = 0;
            this.lastWordScore      = 0;
            this.scrambling         = false;
            this.floatingWords      = [];
            this.letters            = [];
            this.bestWord           = '';
            this.bestWordScore      = 0;
            this.wordCount          = 0;
            this.hasSubmittedFirstWord = false;
            this._initialScrambleDone  = false;
            this.wordsSpelledLog    = [];
            this._usedLetters          = new Set();
            this._encyclopediaAwarded  = false;
            this._gauntletsActivations  = 0;
        this._frozenHeartActivations = 0;
        this._earringsActivations    = 0;
        this._earringsBonusedWords   = new Set();
        this._goldKnuckleTotalBonus  = 0;
        this._rainbowGemActivations = 0;
        this._magicMirrorWords      = [];
            this.showEncyclopediaBonus = false;
            this._initialFocusDone  = false;
            this.streakCount        = 0;
            this._lastSubmitTime    = 0;
            clearTimeout(this._streakTimeout);

            clearInterval(this.timerInterval);

            this.generateLetters();
            this.generateFloatingWords();
            this.isResetting = false;



            this._checkCurrentWordValidity();
        }, 1000);
    }

    _resetUsedTiles() {
        // Build the list of bonus tile types earned at this word milestone.
        // Every  4 words → +1 flame
        // Every  9 words → +1 gem
        // Every 15 words → +1 earth
        const bonusTiles = [];
        if (this.wordCount % 4  === 0 && this.wordCount > 0) bonusTiles.push('flame');
        if (this.wordCount % 9  === 0 && this.wordCount > 0) bonusTiles.push('gem');
        if (this.wordCount % 15 === 0 && this.wordCount > 0) bonusTiles.push('lightning');

        // Assign refreshed tiles.
        // Used tiles are always consumed and reset to normal with a new letter,
        // unless a milestone bonus replaces them with a specific colored type.
        // NOTE: colored tile letter-locking only applies during scrambles (handleScramble),
        // not here — tiles used in a valid word are always consumed.
        // Collect letters currently on the grid (non-used tiles) to avoid duplicates on colored tiles
        const gridLetters = new Set(
            this.letters
                .filter(t => !this.usedTileIds.includes(t.id))
                .map(t => t.letter.toUpperCase())
        );

        this.usedTileIds.forEach((id, idx) => {
            const tile = this.letters.find(t => t.id === id);
            if (!tile) return;

            tile.used = false;

            const newType = bonusTiles[idx] || 'normal';
            tile.type     = newType;
            tile.cssClass = tileClassForType(newType);
            tile.counter  = newType === 'lightning' ? (this.activeItems.includes('gold_knuckle') ? 3 : 2) : 0;

            // All tiles: pick a letter not already on the grid or on a colored tile
            let letter = chooseRandomLetter();
            for (let i = 0; i < 26 && gridLetters.has(letter.toUpperCase()); i++) {
                letter = chooseRandomLetter();
            }
            tile.letter = letter;
            gridLetters.add(letter.toUpperCase()); // mark as occupied for subsequent tiles
        });

        ensureVowel(this.letters);
        capRareLetters(this.letters);

        // Arc flash if a lightning tile was just spawned
        if (bonusTiles.includes('lightning')) {
            this._arcFlash();
        }

        this.usedTileIds = [];
        this.currentWord = '';
        this._checkCurrentWordValidity();
    }

    _calculateScore(usedIds) {
        let baseScore     = 0;
        let flameCount    = 0;
        let gemCount      = 0;
        let earthCount    = 0;
        let chocolateCount = 0;

        usedIds.forEach(id => {
            const tile = this.letters.find(t => t.id === id);
            if (!tile) return;

            baseScore += LETTER_SCORE_MAP[tile.letter.toUpperCase()] || 0;

            switch (tile.type) {
                case 'flame':     flameCount++;     break;
                case 'gem':       gemCount++;       break;
                case 'lightning': earthCount++;     break;
                case 'chocolate': chocolateCount++; break;
            }
        });

        // Length bonus: 3=+0, 4=+1, 5=+3, 6=+5, 7=+7, 8=+9, ...
        // Each step beyond 3 letters adds an odd-number progression (+1,+3,+5,...)
        const len = usedIds.length;
        baseScore += len >= 4 ? (len - 4) * 2 + 1 : 0;

        const boostMultiplier =
            (1 + 0.30 * flameCount)    *
            (1 + 0.45 * gemCount)      *
            (1 + 0.30 * chocolateCount)*
            (1 + 0.60 * earthCount);

        return Math.ceil(baseScore * boostMultiplier);
    }

    _addFloatingWord(word) {
        const id       = Date.now();
        const top      = Math.random() * 100;
        const left     = Math.random() * 100;
        const duration = 6 + Math.random() * 4;
        const animation = ANIMATION_TYPES[Math.floor(Math.random() * ANIMATION_TYPES.length)];

        const tiles      = this.usedTileIds.map(id => this.letters.find(t => t.id === id));
        const hasFlame   = tiles.some(t => t?.type === 'flame');
        const hasGem     = tiles.some(t => t?.type === 'gem');
        const hasChoc    = tiles.some(t => t?.type === 'chocolate');
        const hasEarth   = tiles.some(t => t?.type === 'lightning');

        let typeClass = '';
        if (hasEarth)    typeClass = 'lightning-word';
        else if (hasChoc) typeClass = 'chocolate-word';
        else if (hasGem)  typeClass = 'gem-word';
        else if (hasFlame) typeClass = 'flame-word';

        this.floatingWords = [...this.floatingWords, {
            id,
            text: word,
            computedClass: `floating-word ${animation} ${typeClass}`,
            style: `top:${top}vh; left:${left}vw; animation-delay:0s; animation-duration:${duration}s;`
        }];
    }

    _shakeBuilder() {
        // Shake the inner tiles container — not .selected-row2 which has
        // transform: translate(-50%,-50%) for centering that shake would override.
        const builder = this.template.querySelector('.selected-tiles');
        if (builder) {
            builder.classList.add('shake');
            setTimeout(() => builder.classList.remove('shake'), 500);
        }
    }

    _playAudio(type) {
        const src = audioCache[type]?.src;
        if (!src) return;

        const audio = new Audio(src);
        audio.volume = 1;
        audio.play().catch(err => console.warn(`Audio play failed for "${type}"`, err));
    }

    _validateWord(word) {
        return Promise.resolve(this.dictionarySet.has(word.toLowerCase()));
    }

    _checkCurrentWordValidity() {
        // No letters selected: clear invalid state entirely.
        if (this.currentWord.length === 0) {
            this.isCurrentWordInvalid = false;
            return;
        }
        // 1–2 letters: always invalid (too short to submit).
        // 3+ letters: check dictionary.
        if (this.currentWord.length < 3) {
            this.isCurrentWordInvalid = true;
            return;
        }

        this._validateWord(this.currentWord)
            .then(isValid => { this.isCurrentWordInvalid = !isValid; })
            .catch(err => {
                console.error('Word validation failed:', err);
                this.isCurrentWordInvalid = true;
            });
    }

    // Keep public alias used by startBackspaceHold
    checkCurrentWordValidity() { this._checkCurrentWordValidity(); }

    _loadDictionary(attempt = 1) {
        getDictionaryContent()
            .then(base64 => {
                const decodedText   = atob(base64);
                this.dictionarySet  = new Set(decodedText.split('\n').map(w => w.trim().toLowerCase()));
                this.dictionaryLoaded = true;
            })
            .catch(err => {
                console.error(`Dictionary load failed (attempt ${attempt}):`, err);
                // Retry with backoff — dictionary is critical, keep trying
                if (attempt < 5) {
                    setTimeout(() => this._loadDictionary(attempt + 1), attempt * 800);
                }
            });
    }




    _submitAndRefreshLeaderboard() {
        submitLeaderboardEntry({
            playerId:      this.playerId,
            bestWord:      this.bestWord,
            bestWordScore: this.bestWordScore,
            totalWords:    this.wordCount,
            totalScore:    this.lastScore
        })
        .then(() => Promise.all([
            refreshApex(this.topScoresResult),
            refreshApex(this.totalWordsResult),
            refreshApex(this.bestWordsResult)
        ]))
        .then(() => this.dispatchEvent(new RefreshEvent()))
        .catch(err => console.error('Leaderboard submit error', err));
    }

    // ─── Keyboard handlers ────────────────────────────────────────────────────

    _handleKeyPress(event) {
        try {
            if (!event) return;

            const target = event.target;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
                return;
            }

            const key = event.key.toUpperCase();

            if (this.gameOver && key !== 'ENTER') return;

            if (/^[A-Z]$/.test(key)) {
                this._selectLetterByKey(key);
            } else if (key === 'ENTER') {
                if (!this.isGameStarted && !this.gameOver) {
                    this.handleItemConfirm();
                } else if (this.isGameStarted && !this.gameOver && !this.isSubmitDisabled) {
                    this.handleSubmit();
                } else if (this.gameOver) {
                    this._resetGame();
                }
            } else if (key === ' ' && !this.isScrambleDisabled) {
                event.preventDefault();
                this.handleScramble();
            } else if (event.key === 'Backspace' && !event.repeat) {
                // Start hold timer on keydown — fires clear-all after 500ms
                if (this.isGameStarted && this.usedTileIds.length > 0) {
                    event.preventDefault();
                    this._backspaceHeld = false;
                    clearTimeout(this.holdTimeout);
                    this.holdTimeout = setTimeout(() => {
                        this._backspaceHeld = true;
                        this.handleBackspace();
                    }, 500);
                }
            }
        } catch (err) {
            console.error('KeyPress error:', err);
        }
    }

    _handleKeyUp(event) {
        const target = event.target;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
            return;
        }

        if (event.key === 'Backspace') {
            clearTimeout(this.holdTimeout);
            // Only delete one letter on keyup if the hold timer didn't already fire
            if (!this._backspaceHeld && this.isGameStarted && this.usedTileIds.length > 0) {
                this.handleShortBackspace();
            }
            this._backspaceHeld = false;
        }
    }

    // Public aliases bound via window.addEventListener (used before renaming)
    handleKeyPress = (e) => this._handleKeyPress(e);
    handleKeyUp    = (e) => this._handleKeyUp(e);

    _selectLetterByKey(letter) {
        if (this.scrambling) return;

        const matches = this.letters.filter(t => !t.used && t.letter === letter);
        if (matches.length === 0) return;

        matches.sort((a, b) => (TILE_TYPE_PRIORITY[a.type] ?? 5) - (TILE_TYPE_PRIORITY[b.type] ?? 5));

        const tile = matches[0];
        tile.used  = true;
        this.usedTileIds.push(tile.id);
        this.currentWord += tile.letter;
        this._checkCurrentWordValidity();
    }

    // Keep public alias used by greyOutSelectedTiles (template or subclass)
    selectLetterByKey(letter) { this._selectLetterByKey(letter); }

    greyOutSelectedTiles() {
        this.usedTileIds.forEach(id => {
            const tile = this.letters.find(t => t.id === id);
            if (tile) tile.used = true;
        });
    }
}
