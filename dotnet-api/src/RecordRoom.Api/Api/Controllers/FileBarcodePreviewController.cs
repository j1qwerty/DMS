using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Features;

namespace RecordRoom.Api.Api.Controllers;

/// <summary>
/// Read-only barcode label data for one registry file. Queueing and printing
/// remain on the separately authorized BarcodesController.
/// </summary>
[ApiController]
[Route("api/files/{fileId:int}/barcode")]
[Authorize]
[RequireBarcodeFeature]
[Produces("application/json")]
[Tags("Files")]
public sealed class FileBarcodePreviewController(IBarcodeService barcodes) : ControllerBase
{
    [HttpGet("payload")]
    [Authorize(Policy = "perm:files.view")]
    public async Task<IResult> Payload(int fileId, CancellationToken ct)
    {
        var payload = await barcodes.PayloadFor(
            BarcodeSubject.File, fileId.ToString(CultureInfo.InvariantCulture), ct);
        if (payload is null || !string.Equals(
                payload.Subject, BarcodeSubject.File.ToString(), StringComparison.Ordinal))
            return Results.NotFound();

        return Results.Ok(ApiResponse<BarcodePayloadDto>.Ok(payload));
    }
}
