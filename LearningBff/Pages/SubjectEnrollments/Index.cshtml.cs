using LearningBff.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Volo.Abp.AspNetCore.Mvc.UI.RazorPages;

namespace LearningBff.Pages.SubjectEnrollments;

[Authorize(Roles = LearningBffConsts.Admin + "," + LearningBffConsts.Teacher)]
public class IndexModel : AbpPageModel
{
    private readonly SubjectEnrollmentManagementAppService _service;

    public IndexModel(SubjectEnrollmentManagementAppService service) => _service = service;

    public long SubjectId { get; private set; }
    public string SubjectName { get; private set; } = string.Empty;
    public List<Dtos.SubjectEnrollmentStudentDto> Students { get; private set; } = [];
    [BindProperty(SupportsGet = true)] public string? Search { get; set; }
    [TempData] public string? SuccessMessage { get; set; }
    [TempData] public string? ErrorMessage { get; set; }

    public async Task OnGetAsync(long subjectId, string? search = null)
    {
        SubjectId = subjectId;
        Search = search;
        var result = await _service.GetStudentsAsync(subjectId, search);
        SubjectName = result.SubjectName;
        Students = result.Students;
    }

    public async Task<IActionResult> OnPostSetBlockedAsync(long subjectId, Guid userId, bool isBlocked, string? search = null)
    {
        try
        {
            await _service.SetBlockedAsync(subjectId, userId, isBlocked);
            SuccessMessage = isBlocked ? "Đã chặn học viên đăng ký môn học." : "Đã bỏ chặn học viên.";
        }
        catch (Exception ex)
        {
            ErrorMessage = ex.Message;
        }
        return RedirectToPage(new { subjectId, search });
    }
}
