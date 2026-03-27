/**
 * ItemImageTrigger
 * Fires after a file is linked to an Item__c record.
 * Generates a ContentDistribution (public URL) and stores it on Item__c.Image_URL__c.
 */
trigger ItemImageTrigger on ContentDocumentLink (after insert) {
    ItemImageTriggerHandler.handleAfterInsert(Trigger.new);
}
