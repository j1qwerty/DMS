using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261207100000_RecoverableScanOcrJobs")]
public partial class RecoverableScanOcrJobs : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<DateTime>("HeartbeatAt", "ScanOcrJobs", type: "datetime2", nullable: true);
        migrationBuilder.AddColumn<DateTime>("LastEnqueuedAt", "ScanOcrJobs", type: "datetime2", nullable: true);
        migrationBuilder.AddColumn<DateTime>("NextAttemptAt", "ScanOcrJobs", type: "datetime2", nullable: true);
        migrationBuilder.AddColumn<int>("AttemptCount", "ScanOcrJobs", type: "int", nullable: false, defaultValue: 0);
        migrationBuilder.CreateIndex("IX_ScanOcrJobs_Status_NextAttemptAt_RequestedAt", "ScanOcrJobs",
            new[] { "Status", "NextAttemptAt", "RequestedAt" });
        migrationBuilder.CreateIndex("IX_ScanOcrJobs_Status_HeartbeatAt", "ScanOcrJobs",
            new[] { "Status", "HeartbeatAt" });
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex("IX_ScanOcrJobs_Status_NextAttemptAt_RequestedAt", "ScanOcrJobs");
        migrationBuilder.DropIndex("IX_ScanOcrJobs_Status_HeartbeatAt", "ScanOcrJobs");
        migrationBuilder.DropColumn("HeartbeatAt", "ScanOcrJobs");
        migrationBuilder.DropColumn("LastEnqueuedAt", "ScanOcrJobs");
        migrationBuilder.DropColumn("NextAttemptAt", "ScanOcrJobs");
        migrationBuilder.DropColumn("AttemptCount", "ScanOcrJobs");
    }
}
