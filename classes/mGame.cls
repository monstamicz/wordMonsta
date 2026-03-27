public without sharing class mGame {

    private static final Integer LEADERBOARD_LIMIT = 5;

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

    @AuraEnabled
    public static void submitLeaderboardEntry(
        String  playerId,
        String  bestWord,
        Integer bestWordScore,
        Integer totalWords,
        Integer totalScore
    ) {
        insert new LeaderboardEntry__c(
            Player__c          = playerId,
            Best_Word__c       = bestWord,
            Best_Word_Score__c = bestWordScore,
            Total_Words__c     = totalWords,
            Total_Score__c     = totalScore
        );
    }

    @AuraEnabled(cacheable=true)
    public static String getDictionaryContent() {
        StaticResource sr = [
            SELECT Body
            FROM   StaticResource
            WHERE  Name = 'dictionary'
            LIMIT  1
        ];
        return EncodingUtil.base64Encode(sr.Body);
    }

    @AuraEnabled(cacheable=true)
    public static List<Map<String,String>> getAvailableItems() {
        // Image_URL__c is auto-populated by ItemImageTrigger when a file is uploaded to the record.
        // The trigger creates a ContentDistribution public URL stored directly on the record.
        List<Item__c> items = [
            SELECT Id, Name, Description__c, Code__c, Image_URL__c
            FROM   Item__c
            WHERE  Active__c = true
            ORDER  BY Name ASC
        ];

        List<Map<String,String>> result = new List<Map<String,String>>();
        for (Item__c item : items) {
            Map<String,String> row = new Map<String,String>();
            row.put('Id',             item.Id);
            row.put('Name',           item.Name);
            row.put('Description__c', item.Description__c);
            row.put('Code__c',        item.Code__c);
            row.put('ImageUrl',       String.isNotBlank(item.Image_URL__c) ? item.Image_URL__c : '');
            result.add(row);
        }
        return result;
    }
}
