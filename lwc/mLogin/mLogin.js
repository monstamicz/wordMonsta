import { LightningElement, track } from 'lwc';
import { setSession } from 'c/gameSession';
import login    from '@salesforce/apex/mLogin.login';
import register from '@salesforce/apex/mLogin.register';

const ANIMATION_TYPES = ['floatX', 'floatY', 'floatXY', 'floatCircle'];

const FLOATING_WORDS = [
    'aurora', 'bioluminescent', 'chrysalis', 'duskfall', 'ephemeral',
    'fugacious', 'gossamer', 'halcyon', 'iridescent', 'juxtapose',
    'kinesthesia', 'labyrinth', 'maelstrom', 'nocturnal', 'obsidian',
    'phosphene', 'quixotic', 'resplendent', 'solstice', 'twilight',
    'umbra', 'vermillion', 'wanderlust', 'xenolith', 'yesteryear', 'zephyr'
];

export default class mLogin extends LightningElement {

    // ─── Mode ────────────────────────────────────────────────────────────────
    @track isLoginMode = true;

    // ─── Login fields ─────────────────────────────────────────────────────────
    @track loginUsername = '';
    @track loginPassword = '';

    // ─── Register fields ──────────────────────────────────────────────────────
    @track regPlayerName = '';
    @track regUsername   = '';
    @track regPassword   = '';
    @track regConfirm    = '';

    // ─── State ────────────────────────────────────────────────────────────────
    @track isLoading      = false;
    @track errorMessage   = '';
    @track successMessage = '';
    @track showLoginPassword = false;
    @track showRegPassword   = false;
    @track showRegConfirm    = false;
    @track floatingWords  = [];

    // ─── Lifecycle ────────────────────────────────────────────────────────────

    connectedCallback() {
        // Clear password fields on mount — ensures clean state after logout
        this.loginPassword = '';
        this.regPassword   = '';
        this.regConfirm    = '';
        this._generateFloatingWords();
        requestAnimationFrame(() => this._focusFirst());
    }

    renderedCallback() {
        if (!this._focusDone) this._focusFirst();
    }

    // ─── Getters ──────────────────────────────────────────────────────────────

    get loginTabClass()    { return this.isLoginMode  ? 'login-active'    : ''; }
    get registerTabClass() { return !this.isLoginMode ? 'register-active' : ''; }
    get registerFormClass() { return this.isLoginMode ? 'form' : 'form register'; }

    get loginPasswordType() { return this.showLoginPassword ? 'text' : 'password'; }
    get regPasswordType()   { return this.showRegPassword   ? 'text' : 'password'; }
    get regConfirmType()    { return this.showRegConfirm    ? 'text' : 'password'; }

    // ─── Tab switching ────────────────────────────────────────────────────────

    showLogin() {
        this.isLoginMode       = true;
        this.errorMessage      = '';
        this.successMessage    = '';
        this.showLoginPassword = false;
        this._focusDone        = false;
        requestAnimationFrame(() => this._focusFirst());
    }

    showRegister() {
        this.isLoginMode    = false;
        this.errorMessage   = '';
        this.successMessage = '';
        this.showRegPassword = false;
        this.showRegConfirm  = false;
        this._focusDone     = false;
        requestAnimationFrame(() => this._focusFirst());
    }

    // ─── Input handlers ───────────────────────────────────────────────────────

    handleLoginUsername(e)  { this.loginUsername = e.target.value; this._clearMessages(); }
    handleLoginPassword(e)  { this.loginPassword = e.target.value; this._clearMessages(); }
    handleRegPlayerName(e)  { this.regPlayerName = e.target.value; this._clearMessages(); }
    handleRegUsername(e)    { this.regUsername   = e.target.value; this._clearMessages(); }
    handleRegPassword(e)    { this.regPassword   = e.target.value; this._clearMessages(); }
    handleRegConfirm(e)     { this.regConfirm    = e.target.value; this._clearMessages(); }

    handleKeyDown(e) {
        if (e.key === 'Enter') {
            if (this.isLoginMode) this.handleLoginSubmit();
            else                  this.handleRegisterSubmit();
        }
    }

    // ─── Submit handlers ──────────────────────────────────────────────────────

    handleLoginSubmit() {
        this._clearMessages();

        if (!this.loginUsername.trim()) {
            this.errorMessage = 'Please enter your username.';
            return;
        }
        if (!this.loginPassword) {
            this.errorMessage = 'Please enter your password.';
            return;
        }

        this.isLoading = true;

        login({ username: this.loginUsername.trim(), password: this.loginPassword })
            .then(result => {
                this.isLoading = false;
                if (result.success) {
                    this._navigateToGame(result.playerName, result.playerId);
                } else {
                    this.errorMessage = result.message;
                }
            })
            .catch(err => {
                this.isLoading    = false;
                this.errorMessage = 'An unexpected error occurred. Please try again.';
                console.error('Login error:', err);
            });
    }

    handleRegisterSubmit() {
        this._clearMessages();

        if (!this.regPlayerName.trim()) {
            this.errorMessage = 'Please enter a player name.';
            return;
        }
        if (!this.regUsername.trim()) {
            this.errorMessage = 'Please choose a username.';
            return;
        }
        if (!this.regPassword) {
            this.errorMessage = 'Please enter a password.';
            return;
        }
        if (this.regPassword.length < 6) {
            this.errorMessage = 'Password must be at least 6 characters.';
            return;
        }
        if (this.regPassword !== this.regConfirm) {
            this.errorMessage = 'Passwords do not match.';
            return;
        }

        this.isLoading = true;

        register({
            playerName:      this.regPlayerName.trim(),
            username:        this.regUsername.trim(),
            password:        this.regPassword,
            confirmPassword: this.regConfirm
        })
        .then(result => {
            this.isLoading = false;
            if (result.success) {
                this.successMessage = 'Account created! Please log in.';
                this.regPlayerName = '';
                this.regUsername   = '';
                this.regPassword   = '';
                this.regConfirm    = '';
                setTimeout(() => { this.showLogin(); }, 1500);
            } else {
                this.errorMessage = result.message;
            }
        })
        .catch(err => {
            this.isLoading    = false;
            this.errorMessage = 'An unexpected error occurred. Please try again.';
            console.error('Register error:', err);
        });
    }

    // ─── Private helpers ─────────────────────────────────────────────────────

    toggleLoginPassword() { this.showLoginPassword = !this.showLoginPassword; }
    toggleRegPassword()   { this.showRegPassword   = !this.showRegPassword; }
    toggleRegConfirm()    { this.showRegConfirm    = !this.showRegConfirm; }

    _focusDone = false;

    _focusFirst() {
        if (this._focusDone || this.isLoading) return;
        const selector = this.isLoginMode
            ? '[data-id="login-username"]'
            : '[data-id="reg-playername"]';
        const input = this.template.querySelector(selector);
        if (input && document.activeElement !== input) {
            input.focus();
            this._focusDone = true;
        }
    }

    _clearMessages() {
        this.errorMessage   = '';
        this.successMessage = '';
    }

    _navigateToGame(playerName, playerId) {
        // Store in shared session so mGame can read it reliably on mount
        setSession(playerName, playerId);
        // Fire event to parent (mGameApp) to switch view
        this.dispatchEvent(new CustomEvent('loginsuccess'));
    }

    _generateFloatingWords() {
        this.floatingWords = Array.from({ length: 25 }, (_, i) => {
            const text      = FLOATING_WORDS[Math.floor(Math.random() * FLOATING_WORDS.length)];
            const top       = Math.random() * 100;
            const left      = Math.random() * 100;
            const delay     = Math.random() * 10;
            const duration  = 10 + Math.random() * 10;
            const animation = ANIMATION_TYPES[Math.floor(Math.random() * ANIMATION_TYPES.length)];

            return {
                id:           i,
                text,
                computedClass: `floating-word ${animation}`,
                style:         `top:${top}vh; left:${left}vw; animation-delay:${delay}s; animation-duration:${duration}s;`
            };
        });
    }
}
