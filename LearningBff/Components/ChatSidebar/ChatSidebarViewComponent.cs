using Microsoft.AspNetCore.Mvc;
using Volo.Abp.AspNetCore.Mvc;
using Volo.Abp.Users;

namespace LearningBff.Components.ChatSidebar;

[ViewComponent(Name = "ChatSidebar")]
public class ChatSidebarViewComponent : AbpViewComponent
{
    private readonly ICurrentUser _currentUser;

    public ChatSidebarViewComponent(ICurrentUser currentUser)
    {
        _currentUser = currentUser;
    }

    public IViewComponentResult Invoke()
    {
        if (!_currentUser.IsAuthenticated)
            return Content(string.Empty);

        return View("~/Components/ChatSidebar/Default.cshtml");
    }
}
