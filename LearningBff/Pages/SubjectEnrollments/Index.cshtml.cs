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
    public int TotalCount { get; private set; }
    public int PageSize { get; } = 20;
    public int CurrentPage { get; private set; } = 1;
    public int TotalPages => Math.Max(1, (int)Math.Ceiling(TotalCount / (double)PageSize));
    [BindProperty(SupportsGet = true)] public string? Search { get; set; }
    [TempData] public string? SuccessMessage { get; set; }
    [TempData] public string? ErrorMessage { get; set; }

    public async Task OnGetAsync(long subjectId, string? search = null, int page = 1)
    {
        SubjectId = subjectId;
        Search = search;
        CurrentPage = Math.Max(1, page);
        var result = await _service.GetStudentsAsync(subjectId, search, CurrentPage, PageSize);
        SubjectName = result.SubjectName;
        Students = result.Students;
        TotalCount = result.TotalCount;
        if (TotalPages > 0 && CurrentPage > TotalPages)
        {
            CurrentPage = TotalPages;
            result = await _service.GetStudentsAsync(subjectId, search, CurrentPage, PageSize);
            Students = result.Students;
        }
    }

    public async Task<IActionResult> OnPostSetBlockedAsync(long subjectId, Guid userId, bool isBlocked, string? reason = null, string? search = null, int page = 1)
    {
        try
        {
            await _service.SetBlockedAsync(subjectId, userId, isBlocked, reason);
            SuccessMessage = isBlocked ? "Đã chặn học viên đăng ký môn học." : "Đã bỏ chặn học viên.";
        }
        catch (Exception ex)
        {
            ErrorMessage = ex.Message;
        }
        var query = Microsoft.AspNetCore.WebUtilities.QueryHelpers.AddQueryString(
            $"/Subjects/{subjectId}/Enrollments",
            new Dictionary<string, string?>
            {
                ["search"] = search,
                ["page"] = Math.Max(1, page).ToString()
            });
        return Redirect(query);
    }
}
