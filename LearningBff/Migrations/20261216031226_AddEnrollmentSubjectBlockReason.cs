using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LearningBff.Migrations
{
    /// <inheritdoc />
    public partial class AddEnrollmentSubjectBlockReason : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "BlockReason",
                table: "AppEnrollmentSubjects",
                type: "text",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "BlockReason",
                table: "AppEnrollmentSubjects");
        }
    }
}
