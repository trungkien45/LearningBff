using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LearningBff.Migrations
{
    /// <inheritdoc />
    public partial class RepairConversationParticipantRelationship : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_AppConversationParticipants_AppConversations_ConversationId1",
                table: "AppConversationParticipants");

            migrationBuilder.DropIndex(
                name: "IX_AppConversationParticipants_ConversationId1",
                table: "AppConversationParticipants");

            migrationBuilder.DropColumn(
                name: "ConversationId1",
                table: "AppConversationParticipants");

            migrationBuilder.Sql(
                """
                SELECT setval(
                    pg_get_serial_sequence('"AppConversationParticipants"', 'Id'),
                    COALESCE((SELECT MAX("Id") FROM "AppConversationParticipants"), 1),
                    EXISTS (SELECT 1 FROM "AppConversationParticipants")
                );
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<long>(
                name: "ConversationId1",
                table: "AppConversationParticipants",
                type: "bigint",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_AppConversationParticipants_ConversationId1",
                table: "AppConversationParticipants",
                column: "ConversationId1");

            migrationBuilder.AddForeignKey(
                name: "FK_AppConversationParticipants_AppConversations_ConversationId1",
                table: "AppConversationParticipants",
                column: "ConversationId1",
                principalTable: "AppConversations",
                principalColumn: "Id");
        }
    }
}
