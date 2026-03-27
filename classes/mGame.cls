// without sharing is intentional: leaderboard and item data must be readable
// by Experience Cloud guest users who have no record-level sharing context.
public without sharing class mGame {

    private static final Integer LEADERBOARD_LIMIT = 10;

    // ─── Typed wrapper for Item__c — replaces the fragile Map<String,String> ─

    public class ItemWrapper {
        @AuraEnabled public String Id;
        @AuraEnabled public String Name;
        @AuraEnabled public String description;
        @AuraEnabled public String code;
        @AuraEnabled public String imageUrl;
    }

    // ─── Leaderboard queries ──────────────────────────────────────────────────

    @AuraEnabled(cacheable=true)
    public static List<LeaderboardEntry__c> getTopScoreEntries() {
        return [
            SELECT Id, Player_Name__c, Total_Score__c
            FROM   LeaderboardEntry__c
            ORDER  BY Total_Score__c DESC, CreatedDate DESC
            LIMIT  :LEADERBOARD_LIMIT
        ];
    }

    @AuraEnabled(cacheable=true)
    public static List<LeaderboardEntry__c> getTotalWordEntries() {
        return [
            SELECT Id, Player_Name__c, Total_Words__c
            FROM   LeaderboardEntry__c
            ORDER  BY Total_Words__c DESC, CreatedDate DESC
            LIMIT  :LEADERBOARD_LIMIT
        ];
    }

    @AuraEnabled(cacheable=true)
    public static List<LeaderboardEntry__c> getBestWordEntries() {
        return [
            SELECT Id, Player_Name__c, Best_Word__c, Best_Word_Score__c
            FROM   LeaderboardEntry__c
            ORDER  BY Best_Word_Score__c DESC, CreatedDate DESC
            LIMIT  :LEADERBOARD_LIMIT
        ];
    }

    // ─── Score submission ─────────────────────────────────────────────────────

    @AuraEnabled
    public static void submitLeaderboardEntry(
        String  playerId,
        String  bestWord,
        Integer bestWordScore,
        Integer totalWords,
        Integer totalScore
    ) {
        // Validate that playerId belongs to a real Player__c record.
        // Prevents forged submissions for arbitrary IDs.
        if (String.isBlank(playerId)) {
            throw new AuraHandledException('Player ID is required.');
        }
        List<Player__c> players = [SELECT Id FROM Player__c WHERE Id = :playerId LIMIT 1];
        if (players.isEmpty()) {
            throw new AuraHandledException('Invalid player.');
        }

        // Clamp values to physically achievable maximums.
        // Silently caps impossible values rather than rejecting, so network
        // glitches or edge-case gameplay never prevent a score being saved.
        totalScore    = totalScore    != null ? Math.min(totalScore,    999999) : 0;
        bestWordScore = bestWordScore != null ? Math.min(bestWordScore,  99999) : 0;
        totalWords    = totalWords    != null ? Math.min(totalWords,      9999) : 0;

        insert new LeaderboardEntry__c(
            Player__c          = playerId,
            Best_Word__c       = bestWord,
            Best_Word_Score__c = bestWordScore,
            Total_Words__c     = totalWords,
            Total_Score__c     = totalScore
        );
    }

    // ─── Item catalogue ───────────────────────────────────────────────────────

    /**
     * Returns active items with their public image URLs.
     * Image_URL__c is auto-populated by ItemImageTrigger when a file is
     * uploaded to the record; the trigger creates a ContentDistribution URL.
     */
    @AuraEnabled(cacheable=true)
    public static List<ItemWrapper> getAvailableItems() {
        List<Item__c> items = [
            SELECT Id, Name, Description__c, Code__c, Image_URL__c
            FROM   Item__c
            WHERE  Active__c = true
            ORDER  BY Name ASC
        ];

        List<ItemWrapper> result = new List<ItemWrapper>();
        for (Item__c item : items) {
            ItemWrapper w    = new ItemWrapper();
            w.Id          = item.Id;
            w.Name        = item.Name;
            w.description = item.Description__c;
            w.code        = item.Code__c;
            w.imageUrl    = String.isNotBlank(item.Image_URL__c) ? item.Image_URL__c : '';
            result.add(w);
        }
        return result;
    }

    // NOTE: getDictionaryContent was removed.
    // The dictionary is now fetched directly from its Static Resource URL in the
    // LWC component, which is faster (no Apex hop) and works on public Experience
    // Cloud sites. Ensure the 'dictionary' Static Resource is set to Public visibility.
}