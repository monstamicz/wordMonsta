// without sharing is intentional: this class performs custom authentication
// for both internal users and Experience Cloud guest users, who have no
// record-level sharing context. All SOQL is parameterised to prevent injection.
public without sharing class mLogin {

    // ─── Password hashing ────────────────────────────────────────────────────

    private static final String HASH_SEP = '|';

    /** Generate a 32-character random hex salt. */
    private static String generateSalt() {
        return EncodingUtil.convertToHex(Crypto.generateAesKey(128));
    }

    /** SHA-256 hash of (salt + plainPassword), returned as hex. */
    private static String hashPassword(String salt, String plainPassword) {
        Blob data = Blob.valueOf(salt + plainPassword);
        return EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', data));
    }

    /** Build the value stored in Password__c: "{salt}|{hash}". */
    private static String buildStoredPassword(String plainPassword) {
        String salt = generateSalt();
        return salt + HASH_SEP + hashPassword(salt, plainPassword);
    }

    /**
     * Verify inputPassword against storedValue.
     * Handles both the new hashed format "{salt}|{hash}" and the legacy
     * plain-text format so existing accounts continue to work during migration.
     */
    private static Boolean checkPassword(String storedValue, String inputPassword) {
        if (String.isBlank(storedValue) || String.isBlank(inputPassword)) return false;
        if (storedValue.contains(HASH_SEP)) {
            // New format: extract salt and compare hashes
            Integer sepIdx = storedValue.indexOf(HASH_SEP);
            String  salt   = storedValue.substring(0, sepIdx);
            String  hash   = storedValue.substring(sepIdx + 1);
            return hashPassword(salt, inputPassword) == hash;
        }
        // Legacy plain-text — compare directly; will be upgraded on successful login
        return storedValue == inputPassword;
    }

    // ─── Result wrapper ───────────────────────────────────────────────────────

    public class LoginResult {
        @AuraEnabled public Boolean success;
        @AuraEnabled public String  message;
        @AuraEnabled public String  playerName;
        @AuraEnabled public String  playerId;

        public LoginResult(Boolean success, String message, String playerName, String playerId) {
            this.success    = success;
            this.message    = message;
            this.playerName = playerName;
            this.playerId   = playerId;
        }
    }

    // ─── Apex actions ─────────────────────────────────────────────────────────

    @AuraEnabled
    public static LoginResult login(String username, String password) {
        if (String.isBlank(username)) {
            return new LoginResult(false, 'Username is required.', null, null);
        }
        if (String.isBlank(password)) {
            return new LoginResult(false, 'Password is required.', null, null);
        }

        List<Player__c> players = [
            SELECT Id, Name, Username__c, Password__c
            FROM   Player__c
            WHERE  Username__c = :username.trim()
            LIMIT  1
        ];

        if (players.isEmpty()) {
            return new LoginResult(false, 'Username not found.', null, null);
        }

        Player__c player = players[0];

        if (!checkPassword(player.Password__c, password)) {
            return new LoginResult(false, 'Incorrect password.', null, null);
        }

        // Silently upgrade legacy plain-text passwords to hashed format on first
        // successful login — transparent to the user, non-fatal if it fails.
        Boolean isLegacy = !player.Password__c.contains(HASH_SEP);
        if (isLegacy) {
            try {
                player.Password__c = buildStoredPassword(password);
                update player;
            } catch (Exception e) {
                // Non-fatal — login still succeeds even if upgrade fails
            }
        }

        return new LoginResult(true, 'Login successful.', player.Name, player.Id);
    }

    @AuraEnabled
    public static LoginResult register(String playerName, String username, String password, String confirmPassword) {
        if (String.isBlank(playerName)) {
            return new LoginResult(false, 'Player name is required.', null, null);
        }
        if (String.isBlank(username)) {
            return new LoginResult(false, 'Username is required.', null, null);
        }
        if (String.isBlank(password)) {
            return new LoginResult(false, 'Password is required.', null, null);
        }
        if (password != confirmPassword) {
            return new LoginResult(false, 'Passwords do not match.', null, null);
        }
        if (password.length() < 6) {
            return new LoginResult(false, 'Password must be at least 6 characters.', null, null);
        }

        List<Player__c> existing = [
            SELECT Id FROM Player__c
            WHERE  Username__c = :username.trim()
            LIMIT  1
        ];

        if (!existing.isEmpty()) {
            return new LoginResult(false, 'Username is already taken.', null, null);
        }

        Player__c newPlayer = new Player__c(
            Name        = playerName.trim(),
            Username__c = username.trim(),
            Password__c = buildStoredPassword(password) // always store hashed
        );
        insert newPlayer;

        return new LoginResult(true, 'Account created successfully.', newPlayer.Name, newPlayer.Id);
    }
}