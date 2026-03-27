public without sharing class ItemImageTriggerHandler {

    public static void handleAfterInsert(List<ContentDocumentLink> links) {

        // Only process links where the LinkedEntity is an Item__c record
        Set<Id> itemIds     = new Set<Id>();
        Map<Id, Id> itemToDocMap = new Map<Id, Id>(); // ItemId → ContentDocumentId

        for (ContentDocumentLink link : links) {
            String objType = link.LinkedEntityId.getSObjectType().getDescribe().getName();
            if (objType == 'Item__c') {
                itemIds.add(link.LinkedEntityId);
                itemToDocMap.put(link.LinkedEntityId, link.ContentDocumentId);
            }
        }

        if (itemIds.isEmpty()) return;

        // Get the latest published version for each document
        Map<Id, Id> docToVersionMap = new Map<Id, Id>(); // DocId → VersionId
        for (ContentVersion cv : [
            SELECT Id, ContentDocumentId
            FROM   ContentVersion
            WHERE  ContentDocumentId IN :itemToDocMap.values()
            AND    IsLatest = true
        ]) {
            docToVersionMap.put(cv.ContentDocumentId, cv.Id);
        }

        // Build map: ItemId → VersionId
        Map<Id, Id> itemToVersionMap = new Map<Id, Id>();
        for (Id itemId : itemToDocMap.keySet()) {
            Id docId = itemToDocMap.get(itemId);
            if (docToVersionMap.containsKey(docId)) {
                itemToVersionMap.put(itemId, docToVersionMap.get(docId));
            }
        }

        if (itemToVersionMap.isEmpty()) return;

        // Create ContentDistribution for each version (public delivery URL)
        List<ContentDistribution> distributions = new List<ContentDistribution>();
        for (Id versionId : itemToVersionMap.values()) {
            distributions.add(new ContentDistribution(
                Name                             = 'Item Image Public URL',
                ContentVersionId                 = versionId,
                PreferencesAllowViewInBrowser    = true,
                PreferencesLinkLatestVersion     = true,
                PreferencesNotifyOnVisit         = false,
                PreferencesPasswordRequired      = false,
                PreferencesAllowOriginalDownload = true
            ));
        }
        insert distributions;

        // Re-query to get generated URLs
        Map<Id, String> versionUrlMap = new Map<Id, String>(); // VersionId → URL
        for (ContentDistribution cd : [
            SELECT ContentVersionId, ContentDownloadUrl
            FROM   ContentDistribution
            WHERE  Id IN :distributions
        ]) {
            if (String.isNotBlank(cd.ContentDownloadUrl)) {
                versionUrlMap.put(cd.ContentVersionId, cd.ContentDownloadUrl);
            }
        }

        // Update Image_URL__c on each Item__c
        List<Item__c> itemsToUpdate = new List<Item__c>();
        for (Id itemId : itemToVersionMap.keySet()) {
            Id versionId = itemToVersionMap.get(itemId);
            if (versionUrlMap.containsKey(versionId)) {
                itemsToUpdate.add(new Item__c(
                    Id          = itemId,
                    Image_URL__c = versionUrlMap.get(versionId)
                ));
            }
        }

        if (!itemsToUpdate.isEmpty()) {
            update itemsToUpdate;
        }
    }
}
