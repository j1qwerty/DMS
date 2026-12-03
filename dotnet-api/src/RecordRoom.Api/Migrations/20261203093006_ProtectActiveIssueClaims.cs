using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RecordRoom.Api.Migrations
{
    /// <inheritdoc />
    public partial class ProtectActiveIssueClaims : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Do not pick a winner for historical duplicate open receipts.
            // An operator must validate physical custody and record an explicit
            // return/correction before this constraint can be installed.
            migrationBuilder.Sql("""
                IF EXISTS (
                    SELECT RecordFileId
                    FROM IssueLines
                    WHERE ReturnedAt IS NULL
                    GROUP BY RecordFileId
                    HAVING COUNT(*) > 1
                )
                BEGIN
                    THROW 51000, 'ProtectActiveIssueClaims stopped: IssueLines contains files on multiple active receipts. Inspect SELECT RecordFileId, IssueReceiptId, Barcode FROM IssueLines WHERE ReturnedAt IS NULL ORDER BY RecordFileId, IssueReceiptId; reconcile each file with an authorized physical-record review, preserve all receipt numbers, then rerun migration.', 1;
                END;
                """);

            migrationBuilder.CreateIndex(
                name: "IX_IssueLines_Active_RecordFileId",
                table: "IssueLines",
                column: "RecordFileId",
                unique: true,
                filter: "[ReturnedAt] IS NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_IssueLines_Active_RecordFileId",
                table: "IssueLines");
        }
    }
}
