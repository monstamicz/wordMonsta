public without sharing class mLogin {

    public class LoginResult {
        @AuraEnabled public Boolean  success;
        @AuraEnabled public String   message;
        @AuraEnabled public String   playerName;
        @AuraEnabled public String   playerId;

        public LoginResult(Boolean success, String message, String playerName, String playerId) {
            this.success    = success;
            this.message    = message;
            this.playerName = playerName;
            this.playerId   = playerId;
        }
    }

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

        if (player.Password__c != password) {
            return new LoginResult(false, 'Incorrect password.', null, null);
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
            Name = playerName.trim(),
            Username__c    = username.trim(),
            Password__c    = password
        );
        insert newPlayer;

        return new LoginResult(true, 'Account created successfully.', newPlayer.Name, newPlayer.Id);
    }
}
