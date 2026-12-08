using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261208140000_AddProcessedScanBlobCleanupIntents")]
public partial class AddProcessedScanBlobCleanupIntents : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "ProcessedScanBlobCleanups",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("SqlServer:Identity", "1, 1"),
                StorageKey = table.Column<string>(type: "nvarchar(80)", maxLength: 80, nullable: false),
                RequestedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                Attempts = table.Column<int>(type: "int", nullable: false),
                NextAttemptAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                LeaseUntil = table.Column<DateTime>(type: "datetime2", nullable: true)
            },
            constraints: table => table.PrimaryKey("PK_ProcessedScanBlobCleanups", x => x.Id));

        migrationBuilder.CreateIndex(
            name: "IX_ProcessedScanBlobCleanups_NextAttemptAt_LeaseUntil",
            table: "ProcessedScanBlobCleanups",
            columns: new[] { "NextAttemptAt", "LeaseUntil" });
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(name: "ProcessedScanBlobCleanups");
    }
}
