using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Volo.Abp.Domain.Repositories;
using Volo.Abp.AspNetCore.SignalR;
using LearningBff.Entities;

namespace LearningBff.Hubs;

[Authorize]
public class ChatHub : AbpHub
{
    private readonly IRepository<ConversationParticipant, long> _participantRepository;

    public ChatHub(IRepository<ConversationParticipant, long> participantRepository)
    {
        _participantRepository = participantRepository;
    }

    public async Task JoinConversation(long conversationId)
    {
        await EnsureParticipantAsync(conversationId);
        await Groups.AddToGroupAsync(Context.ConnectionId, GetConversationGroupName(conversationId));
    }

    public async Task LeaveConversation(long conversationId)
    {
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, GetConversationGroupName(conversationId));
    }

    public async Task Typing(long conversationId, bool isTyping)
    {
        await EnsureParticipantAsync(conversationId);
        var groupName = GetConversationGroupName(conversationId);
        await Clients.OthersInGroup(groupName).SendAsync("UserTyping", new
        {
            ConversationId = conversationId,
            UserId = CurrentUser.Id,
            UserName = CurrentUser.UserName,
            IsTyping = isTyping
        });
    }

    private async Task EnsureParticipantAsync(long conversationId)
    {
        if (conversationId <= 0 || CurrentUser.Id == null ||
            !await (await _participantRepository.GetQueryableAsync()).AnyAsync(p =>
                p.ConversationId == conversationId && p.UserId == CurrentUser.Id.Value && p.LeftAt == null))
        {
            throw new HubException("Bạn không có quyền truy cập cuộc trò chuyện này.");
        }
    }

    private static string GetConversationGroupName(long conversationId) => $"conversation-{conversationId}";
}

