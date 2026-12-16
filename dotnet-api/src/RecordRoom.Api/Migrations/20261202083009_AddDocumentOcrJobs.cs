using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RecordRoom.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddDocumentOcrJobs : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "DocumentOcrJobs",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    RecordFileId = table.Column<int>(type: "int", nullable: false),
                    DocumentId = table.Column<long>(type: "bigint", nullable: false),
                    SourceVersion = table.Column<int>(type: "int", nullable: false),
                    Status = table.Column<string>(type: "nvarchar(24)", maxLength: 24, nullable: false),
                    Stage = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    RequestedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    StartedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    FinishedAt = table.Column<DateTime>(type: "datetime2", nullable: true),
                    TotalPages = table.Column<int>(type: "int", nullable: true),
                    PagesCompleted = table.Column<int>(type: "int", nullable: false),
                    ResultRevision = table.Column<int>(type: "int", nullable: true),
                    FailureCode = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_DocumentOcrJobs", x => x.Id);
                    table.ForeignKey(
                        name: "FK_DocumentOcrJobs_Files_RecordFileId",
                        column: x => x.RecordFileId,
                        principalTable: "Files",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_DocumentOcrJobs_RecordFileId_DocumentId",
                table: "DocumentOcrJobs",
                columns: new[] { "RecordFileId", "DocumentId" },
                unique: true,
                filter: "[Status] IN ('Queued', 'Running')");

            migrationBuilder.CreateIndex(
                name: "IX_DocumentOcrJobs_RecordFileId_DocumentId_RequestedAt",
                table: "DocumentOcrJobs",
                columns: new[] { "RecordFileId", "DocumentId", "RequestedAt" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "DocumentOcrJobs");
        }
    }
}
