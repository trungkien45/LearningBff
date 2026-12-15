using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Volo.Abp;
using Volo.Abp.Application.Dtos;
using Volo.Abp.Authorization;
using Volo.Abp.Domain.Entities;
using Volo.Abp.Domain.Repositories;
using Volo.Abp.Identity;
using Volo.Abp.Users;
using LearningBff.Dtos.Chat;
using LearningBff.Entities;
using LearningBff.Hubs;

namespace LearningBff.Services.Chat;

public class ConversationAppService : LearningBffAppService
{
    private readonly IRepository<Conversation, long> _conversationRepository;
    private readonly IRepository<ConversationParticipant, long> _participantRepository;
    private readonly IRepository<Message, long> _messageRepository;
    private readonly IRepository<IdentityUser, Guid> _userRepository;
    private readonly IRepository<Subject, long> _subjectRepository;
    private readonly IHubContext<ChatHub> _chatHubContext;
    private readonly IChatAttachmentStorageService _chatAttachmentStorageService;

    public ConversationAppService(
        IRepository<Conversation, long> conversationRepository,
        IRepository<ConversationParticipant, long> participantRepository,
        IRepository<Message, long> messageRepository,
        IRepository<IdentityUser, Guid> userRepository,
        IRepository<Subject, long> subjectRepository,
        IHubContext<ChatHub> chatHubContext,
        IChatAttachmentStorageService chatAttachmentStorageService)
    {
        _conversationRepository = conversationRepository;
        _participantRepository = participantRepository;
        _messageRepository = messageRepository;
        _userRepository = userRepository;
        _subjectRepository = subjectRepository;
        _chatHubContext = chatHubContext;
        _chatAttachmentStorageService = chatAttachmentStorageService;
    }

    public async Task<ConversationPagedResultDto> GetConversationsAsync(GetConversationsInput input)
    {
        var userId = CurrentUser.GetId();
        var baseQuery = (await _conversationRepository.GetQueryableAsync())
            .Where(c => c.Participants.Any(p => p.UserId == userId && p.LeftAt == null));

        var totalUnreadCount = await baseQuery.SumAsync(c => c.Messages.Count(m =>
            m.SenderId != userId &&
            m.Id > (c.Participants
                .Where(p => p.UserId == userId && p.LeftAt == null)
                .Select(p => p.LastReadMessageId)
                .FirstOrDefault() ?? 0)));

        var query = baseQuery;

        if (input.Type.HasValue)
        {
            query = query.Where(c => c.Type == input.Type.Value);
        }

        if (!input.Filter.IsNullOrWhiteSpace())
        {
            query = query.Where(c => c.Participants
                .Where(p => p.UserId == userId && p.LeftAt == null)
                .Select(p => p.TitleDisplay)
                .FirstOrDefault()!.Contains(input.Filter));
        }
        else
        {
            query = query.Where(q => q.Participants
                .Where(p => p.UserId == userId && p.LeftAt == null)
                .FirstOrDefault().IsHide == false);
        }
        query = query.OrderByDescending(c => c.LastModificationTime);
        var totalCount = await query.CountAsync();
        var conversations = await query
            .Skip(input.SkipCount)
            .Take(input.MaxResultCount)
            .Select(c => new ConversationDto
            {
                Id = c.Id,
                TargetUserId = c.Type == TypeConversation.Private
                    ? c.Participants.Where(p => p.UserId != userId && p.LeftAt == null)
                        .Select(p => (Guid?)p.UserId).FirstOrDefault()
                    : null,
                Title = c.Participants
                    .Where(p => p.UserId == userId && p.LeftAt == null)
                    .Select(p => p.TitleDisplay)
                    .FirstOrDefault() ?? c.Title,
                Type = c.Type,
                CurrentUserRole = c.SubjectId.HasValue
                    ? (c.Subject!.Teachers.Any(t => t.Id == userId) ? Role.Teacher : Role.User)
                    : c.Participants
                        .Where(p => p.UserId == userId && p.LeftAt == null)
                        .Select(p => (Role?)p.Role)
                        .FirstOrDefault(),
                SubjectId = c.SubjectId,
                AvatarUrl = c.AvatarUrl,
                IsHide = c.Participants
                    .Where(p => p.UserId == userId && p.LeftAt == null)
                    .Select(p => p.IsHide)
                    .FirstOrDefault(),
                IsMuted = c.Participants
                    .Where(p => p.UserId == userId && p.LeftAt == null)
                    .Select(p => p.IsMuted)
                    .FirstOrDefault(),
                UnreadCount = c.Messages.Count(m =>
                    m.SenderId != userId &&
                    m.Id > (c.Participants
                        .Where(p => p.UserId == userId && p.LeftAt == null)
                        .Select(p => p.LastReadMessageId)
                        .FirstOrDefault() ?? 0)),
                LastMessage = c.Messages
                    .OrderByDescending(m => m.CreationTime)
                    .Select(m => new MessageDto
                    {
                        Id = m.Id,
                        ConversationId = m.ConversationId,
                        SenderId = m.SenderId,
                        SenderUserName = m.User != null ? m.User.UserName : string.Empty,
                        SenderFullName = m.User != null ? $"{m.User.Surname} {m.User.Name}".Trim() : null,
                        Content = m.Content,
                        MessageType = m.MessageType,
                        ReplyToMessageId = m.ReplyToMessageId,
                        CreationTime = m.CreationTime
                    })
                    .FirstOrDefault()
            }).ToListAsync();

        return new ConversationPagedResultDto(totalCount, conversations, totalUnreadCount);
    }

    public async Task<ConversationDetailDto> GetConversationDetailAsync(long conversationId)
    {
        var userId = CurrentUser.GetId();
        var query = (await _conversationRepository.GetQueryableAsync())
            .Where(c => c.Id == conversationId && c.Participants.Any(p => p.UserId == userId && p.LeftAt == null))
            .Include(c => c.Participants).ThenInclude(p => p.User)
            .Include(c => c.Messages).ThenInclude(m => m.Attachments);

        var result = await query.Select(c => new ConversationDetailDto
        {
            Id = c.Id,
            TargetUserId = c.Type == TypeConversation.Private
                ? c.Participants.Where(p => p.UserId != userId && p.LeftAt == null)
                    .Select(p => (Guid?)p.UserId).FirstOrDefault()
                : null,
            Title = c.Participants
                .Where(p => p.UserId == userId && p.LeftAt == null)
                .Select(p => p.TitleDisplay)
                .FirstOrDefault() ?? c.Title,
            Type = c.Type,
            CurrentUserRole = c.SubjectId.HasValue
                ? (c.Subject!.Teachers.Any(t => t.Id == userId) ? Role.Teacher : Role.User)
                : c.Participants
                    .Where(p => p.UserId == userId && p.LeftAt == null)
                    .Select(p => (Role?)p.Role)
                    .FirstOrDefault(),
            SubjectId = c.SubjectId,
            AvatarUrl = c.AvatarUrl,
            IsHide = c.Participants
                .Where(p => p.UserId == userId && p.LeftAt == null)
                .Select(p => p.IsHide)
                .FirstOrDefault(),
            IsMuted = c.Participants
                .Where(p => p.UserId == userId && p.LeftAt == null)
                .Select(p => p.IsMuted)
                .FirstOrDefault(),
            Participants = c.Participants
                .Where(p => p.LeftAt == null)
                .Select(p => new ConversationParticipantDto
                {
                    Id = p.Id,
                    ConversationId = p.ConversationId,
                    UserId = p.UserId,
                    UserName = p.User != null ? p.User.UserName : string.Empty,
                    UserFullName = p.User != null ? $"{p.User.Surname} {p.User.Name}".Trim() : null,
                    Role = p.Role,
                    JoinedAt = p.JoinedAt,
                    LeftAt = p.LeftAt,
                    IsMuted = p.IsMuted,
                    LastReadMessageId = p.LastReadMessageId
                }).ToList(),
            LastMessage = c.Messages
                .OrderByDescending(m => m.CreationTime)
                .Select(m => new MessageDto
                {
                    Id = m.Id,
                    ConversationId = m.ConversationId,
                    SenderId = m.SenderId,
                    SenderUserName = m.User != null ? m.User.UserName : string.Empty,
                    SenderFullName = m.User != null ? $"{m.User.Surname} {m.User.Name}".Trim() : null,
                    Content = m.Content,
                    MessageType = m.MessageType,
                    ReplyToMessageId = m.ReplyToMessageId,
                    CreationTime = m.CreationTime
                }).FirstOrDefault()
        }).FirstOrDefaultAsync();

        if (result == null)
        {
            throw new EntityNotFoundException(typeof(Conversation), conversationId);
        }

        return result;
    }

    public async Task<List<ChatUserDto>> GetSearchUsersAsync(string? filter, int maxResultCount = 20)
    {
        if (filter.IsNullOrWhiteSpace() || filter.Trim().Length < 2) return new List<ChatUserDto>();
        var term = filter.Trim();
        var currentUserId = CurrentUser.GetId();
        return await (await _userRepository.GetQueryableAsync())
            .Where(u => u.Id != currentUserId && (u.UserName!.Contains(term) || u.Name!.Contains(term) || u.Surname!.Contains(term)))
            .OrderBy(u => u.UserName)
            .Take(Math.Clamp(maxResultCount, 1, 50))
            .Select(u => new ChatUserDto { Id = u.Id, UserName = u.UserName!, DisplayName = ((u.Name ?? "") + " " + (u.Surname ?? "")).Trim() })
            .ToListAsync();
    }

    [HttpPost]
    public async Task<ConversationDto> StartPrivateConversationAsync(Guid targetUserId)
    {
        var currentUserId = CurrentUser.GetId();
        if (targetUserId == Guid.Empty || targetUserId == currentUserId || !await _userRepository.AnyAsync(u => u.Id == targetUserId))
            throw new UserFriendlyException("Người dùng không hợp lệ.");

        var parts = await _participantRepository.GetQueryableAsync();
        var conversations = await _conversationRepository.GetQueryableAsync();
        var existingId = await (from c in conversations
            where c.Type == TypeConversation.Private
            where parts.Any(p => p.ConversationId == c.Id && p.UserId == currentUserId && p.LeftAt == null)
                && parts.Any(p => p.ConversationId == c.Id && p.UserId == targetUserId && p.LeftAt == null)
            select c.Id).FirstOrDefaultAsync();
        if (existingId > 0) return await GetConversationDetailAsync(existingId);

        var target = await _userRepository.GetAsync(targetUserId);
        var current = await _userRepository.GetAsync(currentUserId);
        var conversation = new Conversation { Type = TypeConversation.Private };
        await _conversationRepository.InsertAsync(conversation, autoSave: true);
        await _participantRepository.InsertManyAsync(new[] {
            new ConversationParticipant { ConversationId = conversation.Id, UserId = currentUserId, Role = Role.User, JoinedAt = DateTime.UtcNow, TitleDisplay = target.UserName ?? "" },
            new ConversationParticipant { ConversationId = conversation.Id, UserId = targetUserId, Role = Role.User, JoinedAt = DateTime.UtcNow, TitleDisplay = current.UserName ?? "" }
        }, autoSave: true);
        return new ConversationDto
        {
            Id = conversation.Id,
            TargetUserId = targetUserId,
            Title = target.UserName ?? "Hội thoại",
            Type = conversation.Type,
            CurrentUserRole = Role.User
        };
    }

    public async Task<ConversationDto> CreateGroupConversationAsync(CreateGroupConversationInput input)
    {
        if (string.IsNullOrWhiteSpace(input.Title))
        {
            throw new UserFriendlyException("Tên nhóm không được để trống.");
        }

        var currentUserId = CurrentUser.GetId();
        var memberIds = input.MemberIds
            .Where(id => id != Guid.Empty && id != currentUserId)
            .Distinct()
            .ToList();
        var allMemberIds = memberIds.Append(currentUserId).ToList();

        var users = await _userRepository.GetListAsync(user => allMemberIds.Contains(user.Id));
        if (users.Count != allMemberIds.Count)
        {
            throw new UserFriendlyException("Một hoặc nhiều thành viên không tồn tại.");
        }

        var conversation = new Conversation
        {
            Title = input.Title.Trim(),
            AvatarUrl = input.AvatarUrl,
            Type = TypeConversation.Group
        };
        await _conversationRepository.InsertAsync(conversation, autoSave: true);

        var participants = allMemberIds.Select(userId => new ConversationParticipant
        {
            ConversationId = conversation.Id,
            TitleDisplay = input.Title.Trim(),
            UserId = userId,
            Role = currentUserId == userId ? Role.Admin : Role.User,
            JoinedAt = DateTime.UtcNow
        }).ToList();
        await _participantRepository.InsertManyAsync(participants, autoSave: true);

        return new ConversationDto
        {
            Id = conversation.Id,
            Title = conversation.Title,
            Type = conversation.Type,
            CurrentUserRole = Role.Admin,
            AvatarUrl = conversation.AvatarUrl
        };
    }

    [HttpPost]
    public async Task<ConversationDto> RenameGroupConversationAsync(RenameGroupConversationInput input)
    {
        var title = input.Title?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(title))
        {
            throw new UserFriendlyException("Tên nhóm không được để trống.");
        }
        if (title.Length > 100)
        {
            throw new UserFriendlyException("Tên nhóm không được dài quá 100 ký tự.");
        }

        var conversation = await GetGroupConversationWithParticipantsAsync(input.ConversationId);
        if (conversation.SubjectId != null)
        {
            throw new UserFriendlyException("Tên nhóm chat môn học được đồng bộ theo tên môn học.");
        }

        ValidateAdminRole(conversation, CurrentUser.GetId(), "Chỉ admin mới có quyền đổi tên nhóm.");

        conversation.Title = title;
        await _conversationRepository.UpdateAsync(conversation, autoSave: true);

        var participants = await _participantRepository.GetListAsync(p => p.ConversationId == conversation.Id);
        foreach (var participant in participants)
        {
            participant.TitleDisplay = title;
            await _participantRepository.UpdateAsync(participant);
        }

        await _chatHubContext.Clients.Group($"conversation-{conversation.Id}").SendAsync("ConversationRenamed", new
        {
            ConversationId = conversation.Id,
            Title = title
        });

        return new ConversationDto
        {
            Id = conversation.Id,
            Title = title,
            Type = conversation.Type,
            CurrentUserRole = Role.Admin,
            AvatarUrl = conversation.AvatarUrl
        };
    }

    [HttpDelete]
    public async Task DeleteGroupConversationAsync(long conversationId)
    {
        var conversation = await GetGroupConversationWithParticipantsAsync(conversationId);
        if (conversation.SubjectId != null)
        {
            throw new UserFriendlyException("Không thể xóa nhóm chat môn học tại đây.");
        }

        ValidateAdminRole(conversation, CurrentUser.GetId(), "Chỉ admin mới có quyền xóa nhóm.");

        var attachmentNames = await (await _messageRepository.GetQueryableAsync())
            .Where(message => message.ConversationId == conversationId)
            .SelectMany(message => message.Attachments)
            .Select(attachment => attachment.BlobName)
            .ToListAsync();

        var now = DateTime.UtcNow;
        var participants = await _participantRepository.GetListAsync(p => p.ConversationId == conversationId && p.LeftAt == null);
        foreach (var participant in participants)
        {
            participant.LeftAt = now;
            await _participantRepository.UpdateAsync(participant, autoSave: true);
        }

        await _conversationRepository.DeleteAsync(conversation, autoSave: true);

        foreach (var attachmentName in attachmentNames.Where(name => !string.IsNullOrWhiteSpace(name)))
        {
            await _chatAttachmentStorageService.DeleteAttachmentAsync(attachmentName);
        }

        await _chatHubContext.Clients.Group($"conversation-{conversationId}").SendAsync("ConversationDeleted", new
        {
            ConversationId = conversationId
        });
    }

    [Authorize]
    public async Task<ConversationDto> GetOrCreateSubjectConversationAsync(long subjectId)
    {
        if (subjectId <= 0)
        {
            throw new UserFriendlyException("Mã môn học không hợp lệ.");
        }

        var currentUserId = CurrentUser.GetId();
        var subject = await GetSubjectWithRelationsAsync(subjectId);
        ValidateUserSubjectAccess(subject, currentUserId);

        var conversationQuery = await _conversationRepository.GetQueryableAsync();
        var conversation = await conversationQuery
            .FirstOrDefaultAsync(c => c.SubjectId == subjectId && c.Type == TypeConversation.Group);
        var teacherIds = subject.Teachers.Select(t => t.Id).ToHashSet();

        if (conversation == null)
        {
            conversation = new Conversation
            {
                SubjectId = subjectId,
                Title = subject.Name,
                Type = TypeConversation.Group
            };
            await _conversationRepository.InsertAsync(conversation, autoSave: true);

            var participantIds = teacherIds
                .Append(currentUserId)
                .Distinct()
                .ToList();
            var participants = participantIds.Select(userId => new ConversationParticipant
            {
                ConversationId = conversation.Id,
                TitleDisplay = subject.Name,
                UserId = userId,
                Role = teacherIds.Contains(userId) ? Role.Teacher : Role.User,
                JoinedAt = DateTime.UtcNow
            }).ToList();
            await _participantRepository.InsertManyAsync(participants, autoSave: true);
        }
        else
        {
            // Keep all currently assigned teachers in the subject group, including
            // teachers assigned after the group was first created.
            var participants = await _participantRepository.GetListAsync(p => p.ConversationId == conversation.Id);
            foreach (var teacherId in teacherIds)
            {
                var teacherParticipant = participants.FirstOrDefault(p => p.UserId == teacherId);
                if (teacherParticipant == null)
                {
                    await _participantRepository.InsertAsync(new ConversationParticipant
                    {
                        ConversationId = conversation.Id,
                        TitleDisplay = subject.Name,
                        UserId = teacherId,
                        Role = Role.Teacher,
                        JoinedAt = DateTime.UtcNow
                    }, autoSave: true);
                }
                else if (teacherParticipant.LeftAt != null || teacherParticipant.Role != Role.Teacher)
                {
                    teacherParticipant.LeftAt = null;
                    teacherParticipant.JoinedAt = DateTime.UtcNow;
                    teacherParticipant.Role = Role.Teacher;
                    await _participantRepository.UpdateAsync(teacherParticipant, autoSave: true);
                }
            }
            var participant = await _participantRepository.FirstOrDefaultAsync(p =>
                p.ConversationId == conversation.Id && p.UserId == currentUserId);
            if (participant == null)
            {
                await _participantRepository.InsertAsync(new ConversationParticipant
                {
                    ConversationId = conversation.Id,
                    TitleDisplay = subject.Name,
                    UserId = currentUserId,
                    Role = teacherIds.Contains(currentUserId) ? Role.Teacher : Role.User,
                    JoinedAt = DateTime.UtcNow
                }, autoSave: true);
            }
            else if (participant.LeftAt != null)
            {
                participant.LeftAt = null;
                participant.JoinedAt = DateTime.UtcNow;
                await _participantRepository.UpdateAsync(participant, autoSave: true);
            }
        }

        return new ConversationDto
        {
            Id = conversation.Id,
            SubjectId = conversation.SubjectId,
            SubjectName = subject.Name,
            Title = conversation.Title,
            Type = conversation.Type,
            CurrentUserRole = teacherIds.Contains(currentUserId) ? Role.Teacher : Role.User,
            AvatarUrl = conversation.AvatarUrl
        };
    }

    public async Task<ConversationParticipantDto> AddMemberAsync(long conversationId, Guid userId)
    {
        var conversation = await GetGroupConversationWithParticipantsAsync(conversationId);

        if (conversation.Participants.Any(p => p.UserId == userId && p.LeftAt == null))
        {
            throw new UserFriendlyException("Thành viên đã tham gia cuộc trò chuyện.");
        }

        if (!await _userRepository.AnyAsync(u => u.Id == userId))
        {
            throw new UserFriendlyException("Người dùng không tồn tại.");
        }

        var currentUserId = CurrentUser.GetId();
        if (conversation.SubjectId != null)
        {
            var subject = await GetSubjectWithRelationsAsync(conversation.SubjectId.Value);
            ValidateTeacherManagementAccess(subject, currentUserId);
            ValidateUserSubjectAccess(subject, userId);
        }
        else
        {
            ValidateAdminRole(conversation, currentUserId, "Chỉ admin mới có quyền thêm thành viên vào cuộc trò chuyện này.");
        }

        // Tái kích hoạt nếu từng rời nhóm trước đó
        var existingParticipant = conversation.Participants.FirstOrDefault(p => p.UserId == userId && p.LeftAt != null);
        if (existingParticipant != null)
        {
            existingParticipant.LeftAt = null;
            existingParticipant.JoinedAt = DateTime.UtcNow;
            await _participantRepository.UpdateAsync(existingParticipant, autoSave: true);
            return MapToParticipantDto(existingParticipant);
        }

        var newParticipant = new ConversationParticipant
        {
            ConversationId = conversationId,
            TitleDisplay = conversation.Title,
            UserId = userId,
            Role = Role.User,
            JoinedAt = DateTime.UtcNow
        };
        await _participantRepository.InsertAsync(newParticipant, autoSave: true);
        return MapToParticipantDto(newParticipant);
    }

    public async Task RemoveMemberAsync(long conversationId, Guid userId)
    {
        var conversation = await GetGroupConversationWithParticipantsAsync(conversationId);
        var targetParticipant = conversation.Participants.FirstOrDefault(p => p.UserId == userId && p.LeftAt == null);
        if (targetParticipant == null)
        {
            throw new UserFriendlyException("Thành viên không tồn tại trong cuộc trò chuyện hoặc đã rời nhóm.");
        }

        var currentUserId = CurrentUser.GetId();
        if (conversation.SubjectId != null)
        {
            var subject = await GetSubjectWithRelationsAsync(conversation.SubjectId.Value);
            ValidateTeacherManagementAccess(subject, currentUserId);
        }
        else
        {
            ValidateAdminRole(conversation, currentUserId, "Chỉ admin mới có quyền gỡ thành viên khỏi cuộc trò chuyện này.");

            if (currentUserId == userId)
            {
                throw new UserFriendlyException("Admin không thể gỡ chính mình khỏi cuộc trò chuyện. Vui lòng chuyển quyền Admin cho một thành viên khác trước khi rời nhóm.");
            }
        }

        targetParticipant.LeftAt = DateTime.UtcNow;
        await _participantRepository.UpdateAsync(targetParticipant, autoSave: true);

        var targetUser = await _userRepository.FirstOrDefaultAsync(u => u.Id == userId);
        var displayName = !string.IsNullOrWhiteSpace(targetUser?.UserName)
            ? targetUser.UserName!
            : "Thành viên";
        var systemContent = $"{displayName} đã bị gỡ khỏi cuộc trò chuyện.";
        var systemMessage = new Message
        {
            ConversationId = conversationId,
            SenderId = currentUserId,
            Content = systemContent,
            MessageType = MessageType.System
        };
        await _messageRepository.InsertAsync(systemMessage, autoSave: true);

        var groupName = $"conversation-{conversationId}";
        await _chatHubContext.Clients.Group(groupName).SendAsync("ReceiveMessage", new MessageDto
        {
            Id = systemMessage.Id,
            ConversationId = conversationId,
            SenderId = currentUserId,
            SenderUserName = CurrentUser.UserName ?? string.Empty,
            SenderFullName = GetCurrentDisplayName(),
            Content = systemContent,
            MessageType = MessageType.System,
            CreationTime = systemMessage.CreationTime
        });
        await _chatHubContext.Clients.Group(groupName).SendAsync("UserLeftConversation", new
        {
            ConversationId = conversationId,
            UserId = userId,
            UserName = targetUser?.UserName
        });
        await _chatHubContext.Clients.User(userId.ToString()).SendAsync("UserLeftConversation", new
        {
            ConversationId = conversationId,
            UserId = userId,
            UserName = targetUser?.UserName
        });
    }

    public async Task LeaveConversationAsync(long conversationId)
    {
        var currentUserId = CurrentUser.GetId();
        var conversation = await _conversationRepository.FirstOrDefaultAsync(c => c.Id == conversationId);
        if (conversation == null)
        {
            throw new EntityNotFoundException(typeof(Conversation), conversationId);
        }

        if (conversation.Type == TypeConversation.Private)
        {
            throw new UserFriendlyException("Không thể rời khỏi cuộc trò chuyện cá nhân 1-1.");
        }

        var participant = await (await _participantRepository.GetQueryableAsync())
            .FirstOrDefaultAsync(p => p.ConversationId == conversationId && p.UserId == currentUserId && p.LeftAt == null);

        if (participant == null)
        {
            throw new UserFriendlyException("Bạn không phải là thành viên hoặc đã rời khỏi cuộc trò chuyện này.");
        }

        // Nhóm môn học
        if (conversation.SubjectId != null)
        {
            var subject = await GetSubjectWithRelationsAsync(conversation.SubjectId.Value);

            var isTeacher = subject.Teachers.Any(t => t.Id == currentUserId);
            if (isTeacher)
            {
                throw new UserFriendlyException("Giáo viên phụ trách không thể rời khỏi nhóm thảo luận của môn học.");
            }

            var isEnrolledStudent = subject.EnrollmentSubjects.Any(e => e.UserId == currentUserId && e.IsActive);
            if (isEnrolledStudent)
            {
                throw new UserFriendlyException("Học sinh đang theo học môn này không thể rời khỏi nhóm thảo luận. Bạn cần hủy đăng ký môn học trước.");
            }
        }
        else if (participant.Role == Role.Admin)
        {
            var otherActiveParticipants = await GetActiveParticipantsAsync(conversationId, currentUserId);
            if (otherActiveParticipants.Count > 0 && !otherActiveParticipants.Any(p => p.Role == Role.Admin))
            {
                throw new UserFriendlyException("Bạn là Admin duy nhất trong nhóm. Vui lòng chỉ định một thành viên khác làm Admin trước khi rời nhóm.");
            }
        }

        participant.LeftAt = DateTime.UtcNow;
        await _participantRepository.UpdateAsync(participant, autoSave: true);

        // Nhóm tự do không còn ai -> dọn dẹp
        var activeCount = await (await _participantRepository.GetQueryableAsync())
            .CountAsync(p => p.ConversationId == conversationId && p.LeftAt == null);

        if (activeCount == 0 && conversation.SubjectId == null)
        {
            await _conversationRepository.DeleteAsync(conversation, autoSave: true);
        }

        // Tin nhắn hệ thống và thông báo realtime
        var displayName = GetCurrentDisplayName();
        var systemContent = $"{displayName} đã rời khỏi cuộc trò chuyện.";
        var systemMessageDto = await CreateAndSaveSystemMessageAsync(conversationId, currentUserId, displayName, systemContent);

        var groupName = $"conversation-{conversationId}";
        await _chatHubContext.Clients.Group(groupName).SendAsync("ReceiveMessage", systemMessageDto);
        await _chatHubContext.Clients.Group(groupName).SendAsync("UserLeftConversation", new
        {
            ConversationId = conversationId,
            UserId = currentUserId,
            UserName = CurrentUser.UserName
        });
    }

    public async Task ToggleMuteConversationAsync(long conversationId)
    {
        var currentUserId = CurrentUser.GetId();
        var participant = await (await _participantRepository.GetQueryableAsync())
            .FirstOrDefaultAsync(p => p.ConversationId == conversationId && p.UserId == currentUserId && p.LeftAt == null);

        if (participant == null)
        {
            throw new UserFriendlyException("Bạn không phải là thành viên của cuộc trò chuyện này.");
        }

        participant.IsMuted = !participant.IsMuted;
        await _participantRepository.UpdateAsync(participant, autoSave: true);
    }

    public async Task SetRoleAsync(long conversationId, Guid userId, Role role)
    {
        var currentUserId = CurrentUser.GetId();
        var conversation = await (await _conversationRepository.GetQueryableAsync())
            .Include(c => c.Participants)
            .FirstOrDefaultAsync(c => c.Id == conversationId);

        if (conversation == null)
        {
            throw new UserFriendlyException("Cuộc trò chuyện không tồn tại.");
        }

        if (conversation.Type == TypeConversation.Private)
        {
            throw new UserFriendlyException("Chỉ có thể thay đổi vai trò trong cuộc trò chuyện nhóm.");
        }

        if (conversation.SubjectId != null)
        {
            throw new UserFriendlyException("Không thể thay đổi vai trò trong cuộc trò chuyện liên quan đến môn học.");
        }

        ValidateAdminRole(conversation, currentUserId, "Bạn không có quyền thay đổi vai trò của người khác.");
        if (role == Role.Teacher)
        {
            throw new UserFriendlyException("Vai trò Teacher chỉ áp dụng cho cuộc trò chuyện nhóm môn học.");
        }
        var targetParticipant = await (await _participantRepository.GetQueryableAsync())
            .FirstOrDefaultAsync(p => p.ConversationId == conversationId && p.UserId == userId && p.LeftAt == null);

        if (targetParticipant == null)
        {
            throw new UserFriendlyException("Người dùng không tồn tại hoặc đã rời khỏi cuộc trò chuyện.");
        }

        if (targetParticipant.Role == Role.Admin && role != Role.Admin)
        {
            var otherAdmins = await (await _participantRepository.GetQueryableAsync())
                .Where(p => p.ConversationId == conversationId && p.Role == Role.Admin && p.LeftAt == null && p.UserId != userId)
                .ToListAsync();

            if (!otherAdmins.Any())
            {
                throw new UserFriendlyException("Người dùng này là Admin duy nhất trong nhóm. Vui lòng chuyển quyền Admin cho một thành viên khác trước khi thay đổi vai trò.");
            }
        }

        targetParticipant.Role = role;
        await _participantRepository.UpdateAsync(targetParticipant, autoSave: true);
    }

    public async Task<bool> ToggleHideConversationAsync(long conversationId)
    {
        var userId = CurrentUser.GetId();
        var participant = await (await _participantRepository.GetQueryableAsync())
            .FirstOrDefaultAsync(p => p.ConversationId == conversationId && p.UserId == userId && p.LeftAt == null);

        if (participant == null)
        {
            throw new EntityNotFoundException(typeof(ConversationParticipant), conversationId);
        }

        participant.IsHide = !participant.IsHide;
        await _participantRepository.UpdateAsync(participant, autoSave: true);
        return participant.IsHide;
    }

    #region Private Helper Methods

    private async Task<Conversation> GetGroupConversationWithParticipantsAsync(long conversationId)
    {
        var conversation = await (await _conversationRepository.GetQueryableAsync())
            .Include(c => c.Participants)
            .FirstOrDefaultAsync(c => c.Id == conversationId);

        if (conversation == null)
        {
            throw new UserFriendlyException("Cuộc trò chuyện không tồn tại.");
        }

        if (conversation.Type == TypeConversation.Private)
        {
            throw new UserFriendlyException("Thao tác này chỉ áp dụng cho cuộc trò chuyện nhóm.");
        }

        return conversation;
    }

    private async Task<Subject> GetSubjectWithRelationsAsync(long subjectId)
    {
        var subject = await (await _subjectRepository.GetQueryableAsync())
            .Include(s => s.Teachers)
            .Include(s => s.EnrollmentSubjects)
            .FirstOrDefaultAsync(s => s.Id == subjectId);

        if (subject == null || !subject.IsActive)
        {
            throw new UserFriendlyException("Môn học không tồn tại hoặc đã ngừng hoạt động.");
        }

        return subject;
    }

    private static void ValidateUserSubjectAccess(Subject subject, Guid userId)
    {
        var isTeacher = subject.Teachers.Any(t => t.Id == userId);
        var isEnrolledStudent = subject.EnrollmentSubjects.Any(e => e.UserId == userId && e.IsActive);
        if (!isTeacher && !isEnrolledStudent)
        {
            throw new AbpAuthorizationException("Người dùng không có quyền tham gia cuộc trò chuyện của môn học này.");
        }
    }

    private static void ValidateTeacherManagementAccess(Subject subject, Guid currentUserId)
    {
        if (!subject.Teachers.Any(t => t.Id == currentUserId))
        {
            throw new AbpAuthorizationException("Bạn không có quyền quản lý thành viên trong cuộc trò chuyện của môn học này.");
        }
    }

    private static void ValidateAdminRole(Conversation conversation, Guid currentUserId, string errorMessage)
    {
        var participant = conversation.Participants.FirstOrDefault(p => p.UserId == currentUserId && p.LeftAt == null);
        if (participant == null || participant.Role != Role.Admin)
        {
            throw new AbpAuthorizationException(errorMessage);
        }
    }

    private async Task<List<ConversationParticipant>> GetActiveParticipantsAsync(long conversationId, Guid excludeUserId)
    {
        return await (await _participantRepository.GetQueryableAsync())
            .Where(p => p.ConversationId == conversationId && p.LeftAt == null && p.UserId != excludeUserId)
            .ToListAsync();
    }

    private string GetCurrentDisplayName()
    {
        var name = $"{CurrentUser.SurName} {CurrentUser.Name}".Trim();
        return !string.IsNullOrWhiteSpace(name) ? name : CurrentUser.UserName ?? "Thành viên";
    }

    private async Task<MessageDto> CreateAndSaveSystemMessageAsync(long conversationId, Guid senderId, string senderName, string content)
    {
        var systemMessage = new Message
        {
            ConversationId = conversationId,
            SenderId = senderId,
            Content = content,
            MessageType = MessageType.System
        };
        await _messageRepository.InsertAsync(systemMessage, autoSave: true);

        return new MessageDto
        {
            Id = systemMessage.Id,
            ConversationId = conversationId,
            SenderId = senderId,
            SenderUserName = CurrentUser.UserName ?? string.Empty,
            SenderFullName = senderName,
            Content = content,
            MessageType = MessageType.System,
            CreationTime = systemMessage.CreationTime
        };
    }

    private static ConversationParticipantDto MapToParticipantDto(ConversationParticipant participant)
    {
        return new ConversationParticipantDto
        {
            Id = participant.Id,
            ConversationId = participant.ConversationId,
            UserId = participant.UserId,
            Role = participant.Role,
            JoinedAt = participant.JoinedAt,
            LeftAt = participant.LeftAt,
            IsMuted = participant.IsMuted,
            LastReadMessageId = participant.LastReadMessageId
        };
    }

    #endregion
}
