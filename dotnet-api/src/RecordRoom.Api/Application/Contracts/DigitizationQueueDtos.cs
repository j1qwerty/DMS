namespace RecordRoom.Api.Application.Contracts;

/// <summary>
/// Review queue summary for one file. Full page/PDF details are loaded only
/// after an operator opens that file, keeping queue rows bounded.
/// </summary>
public sealed record DigitizationReviewQueueDto(
    int FileId,
    string FileBarcode,
    string FileNumber,
    string Subject,
    string Department,
    int PendingScanPages,
    int PendingDeliverables,
    DateTime? LastActivityAt);
