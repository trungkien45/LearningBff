using LearningBff.Dtos;
using LearningBff.Entities;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.SignalR;
using Volo.Abp;
using Volo.Abp.Authorization;
using Volo.Abp.Domain.Repositories;
using Volo.Abp.Identity;
using Volo.Abp.Users;

namespace LearningBff.Services;

[Authorize(Roles = LearningBffConsts.Admin + "," + LearningBffConsts.Teacher)]
public class SubjectEnrollmentManagementAppService : LearningBffAppService
{
    private readonly IRepository<Subject, long> _subjectRepository;
    private readonly IRepository<EnrollmentSubject, long> _enrollmentRepository;
    private readonly IRepository<IdentityUser, Guid> _userRepository;
    private readonly IRepository<ConversationParticipant, long> _participantRepository;
    private readonly IRepository<Conversation, long> _conversationRepository;
    private readonly IRepository<Message, long> _messageRepository;
    private readonly ICurrentUser _currentUser;

    public SubjectEnrollmentManagementAppService(
        IRepository<Subject, long> subjectRepository,
        IRepository<EnrollmentSubject, long> enrollmentRepository,
        IRepository<IdentityUser, Guid> userRepository,
        IRepository<ConversationParticipant, long> participantRepository,
        IRepository<Conversation, long> conversationRepository,
        IRepository<Message, long> messageRepository,
        ICurrentUser currentUser)
    {
        _subjectRepository = subjectRepository;
        _enrollmentRepository = enrollmentRepository;
        _userRepository = userRepository;
        _participantRepository = participantRepository;
        _conversationRepository = conversationRepository;
        _messageRepository = messageRepository;
        _currentUser = currentUser;
    }

    public async Task<(string SubjectName, List<SubjectEnrollmentStudentDto> Students)> GetStudentsAsync(long subjectId, string? search = null)
    {
        await EnsureSubjectAccessAsync(subjectId);
        var users = await _userRepository.GetQueryableAsync();
        var enrollments = await _enrollmentRepository.GetQueryableAsync();
        var teacherRole = await GetRoleIdByNameAsync(LearningBffConsts.Teacher);
        var subjectTeacherIds = await (await _subjectRepository.GetQueryableAsync())
            .Where(s => s.Id == subjectId).SelectMany(s => s.Teachers.Select(t => t.Id)).ToListAsync();
        var userRows = await users.Where(u =>
                !u.Roles.Any(r => r.RoleId == teacherRole) || subjectTeacherIds.Contains(u.Id))
            .Where(u => string.IsNullOrWhiteSpace(search)
                || u.Name.Contains(search!) || u.Surname.Contains(search!)
                || (u.Email != null && u.Email.Contains(search!)) || (u.UserName != null && u.UserName.Contains(search!)))
            .OrderBy(u => u.Name).ThenBy(u => u.Surname)
            .Select(u => new { u.Id, u.Name, u.Surname, u.Email })
            .ToListAsync();
        var enrollmentRows = await enrollments.Where(e => e.SubjectId == subjectId)
            .Select(e => new { e.UserId, e.IsActive, e.IsBlocked }).ToListAsync();
        var enrollmentByUser = enrollmentRows.ToDictionary(e => e.UserId);
        var subject = await _subjectRepository.GetAsync(subjectId);

        var students = userRows.Select(u =>
        {
            enrollmentByUser.TryGetValue(u.Id, out var enrollment);
            return new SubjectEnrollmentStudentDto
            {
                UserId = u.Id,
                Name = $"{u.Name} {u.Surname}".Trim(),
                Email = u.Email,
                IsActive = enrollment?.IsActive == true,
                IsBlocked = enrollment?.IsBlocked == true
            };
        }).ToList();
        return (subject.Name, students);
    }

    private async Task<Guid> GetRoleIdByNameAsync(string roleName)
    {
        var roleManager = LazyServiceProvider.GetRequiredService<Volo.Abp.Identity.IdentityRoleManager>();
        var role = await roleManager.FindByNameAsync(roleName);
        return role?.Id ?? Guid.Empty;
    }

    public async Task SetBlockedAsync(long subjectId, Guid userId, bool isBlocked)
    {
        var subject = await EnsureSubjectAccessAsync(subjectId);
        var user = await _userRepository.GetAsync(userId);
        var teacherRoleId = await GetRoleIdByNameAsync(LearningBffConsts.Teacher);
        if (user.Roles.Any(r => r.RoleId == teacherRoleId) && !subject.Teachers.Any(t => t.Id == userId))
            throw new UserFriendlyException("Chỉ giáo viên được phân công môn này mới có thể tự chặn đăng ký.");
        var enrollment = await _enrollmentRepository.FirstOrDefaultAsync(e => e.SubjectId == subjectId && e.UserId == userId);
        if (enrollment == null)
        {
            enrollment = new EnrollmentSubject
            {
                SubjectId = subjectId,
                UserId = userId,
                IsActive = false,
                IsBlocked = isBlocked,
                RegisteredAt = DateTime.UtcNow
            };
            await _enrollmentRepository.InsertAsync(enrollment, autoSave: true);
        }
        else
        {
            enrollment.IsBlocked = isBlocked;
            if (isBlocked && enrollment.IsActive)
            {
                enrollment.IsActive = false;
                enrollment.UnregisteredAt = DateTime.UtcNow;
            }
            await _enrollmentRepository.UpdateAsync(enrollment, autoSave: true);
        }

        if (isBlocked)
            await RemoveFromSubjectChatAsync(subjectId, userId, user, subject.Name);
    }

    private async Task<Subject> EnsureSubjectAccessAsync(long subjectId)
    {
        var subject = await _subjectRepository.WithDetailsAsync(s => s.Teachers);
        var found = await subject.FirstOrDefaultAsync(s => s.Id == subjectId);
        if (found == null)
            throw new UserFriendlyException("Không tìm thấy môn học.");
        if (!CurrentUser.IsInRole(LearningBffConsts.Admin) && !found.Teachers.Any(t => t.Id == _currentUser.Id))
            throw new AbpAuthorizationException("Bạn không được phân công giảng dạy môn học này.");
        return found;
    }

    private async Task RemoveFromSubjectChatAsync(long subjectId, Guid userId, IdentityUser user, string subjectName)
    {
        // Leaving the chat is handled through the same participant state used by subject chat membership.
        var conversation = await _conversationRepository.FirstOrDefaultAsync(c => c.SubjectId == subjectId && c.Type == TypeConversation.Group);
        if (conversation == null) return;
        var participant = await _participantRepository.FirstOrDefaultAsync(p => p.ConversationId == conversation.Id && p.UserId == userId && p.LeftAt == null);
        if (participant == null) return;

        participant.LeftAt = DateTime.UtcNow;
        await _participantRepository.UpdateAsync(participant, autoSave: true);
        var name = $"{user.Name} {user.Surname}".Trim();
        var content = $"{name} đã bị chặn đăng ký môn {subjectName} và được đưa khỏi nhóm.";
        var message = new Message
        {
            ConversationId = conversation.Id,
            SenderId = _currentUser.Id ?? Guid.Empty,
            Content = content,
            MessageType = MessageType.System
        };
        await _messageRepository.InsertAsync(message, autoSave: true);
        var hub = LazyServiceProvider.GetRequiredService<Microsoft.AspNetCore.SignalR.IHubContext<LearningBff.Hubs.ChatHub>>();
        await hub.Clients.Group($"conversation-{conversation.Id}").SendAsync("ReceiveMessage", new
        {
            Id = message.Id,
            ConversationId = conversation.Id,
            SenderId = _currentUser.Id ?? Guid.Empty,
            SenderUserName = CurrentUser.UserName ?? string.Empty,
            SenderFullName = CurrentUser.Name ?? "Quản trị viên",
            Content = content,
            MessageType = MessageType.System,
            CreationTime = message.CreationTime
        });
        await hub.Clients.Group($"conversation-{conversation.Id}").SendAsync("UserLeftConversation", new
        {
            ConversationId = conversation.Id,
            UserId = userId,
            UserName = user.UserName
        });
    }
}
