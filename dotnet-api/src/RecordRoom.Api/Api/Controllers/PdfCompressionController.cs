using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Services;

namespace RecordRoom.Api.Api.Controllers;

[ApiController]
[Route("api")]
[Authorize]
[Produces("application/json")]
[Tags("Digitization")]
public sealed class PdfCompressionController(IPdfCompressionService compression) : ControllerBase
{
    [Authorize(Policy = "perm:digitization.upload")]
    [HttpPost("files/{fileId:int}/documents/{documentId:long}/compress")]
    public async Task<IResult> CompressDocument(
        int fileId, long documentId, PdfCompressionInput input, CancellationToken ct) =>
        ApiResults.FromResult(await compression.CompressDocumentAsync(fileId, documentId, input, ct));

    [Authorize(Policy = "perm:digitization.upload")]
    [HttpPost("derivatives/{derivativeId:long}/compress")]
    public async Task<IResult> CompressDerivative(
        long derivativeId, PdfCompressionInput input, CancellationToken ct) =>
        ApiResults.FromResult(await compression.CompressDerivativeAsync(derivativeId, input, ct));
}
