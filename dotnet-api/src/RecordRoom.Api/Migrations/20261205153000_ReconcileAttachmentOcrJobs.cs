using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using RecordRoom.Api.Infrastructure.Data;

#nullable disable

namespace RecordRoom.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261205153000_ReconcileAttachmentOcrJobs")]
public partial class ReconcileAttachmentOcrJobs : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<int>(
            name: "AttemptCount",
            table: "DocumentOcrJobs",
            type: "int",
            nullable: false,
            defaultValue: 0);

        migrationBuilder.AddColumn<DateTime>(
            name: "HeartbeatAt",
            table: "DocumentOcrJobs",
            type: "datetime2",
            nullable: true);

        migrationBuilder.AddColumn<DateTime>(
            name: "LastEnqueuedAt",
            table: "DocumentOcrJobs",
            type: "datetime2",
            nullable: true);

        migrationBuilder.AddColumn<DateTime>(
            name: "NextAttemptAt",
            table: "DocumentOcrJobs",
            type: "datetime2",
            nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "AttemptCount", table: "DocumentOcrJobs");
        migrationBuilder.DropColumn(name: "HeartbeatAt", table: "DocumentOcrJobs");
        migrationBuilder.DropColumn(name: "LastEnqueuedAt", table: "DocumentOcrJobs");
        migrationBuilder.DropColumn(name: "NextAttemptAt", table: "DocumentOcrJobs");
    }
}
