using System.Diagnostics;
using HyperMark.Config;
using HyperMark.Storage;

namespace HyperMark.Desktop;

public class TrayApplicationContext : ApplicationContext
{
    private readonly NotifyIcon _trayIcon;
    private readonly ToolStripMenuItem _statusItem;
    private readonly ToolStripMenuItem _toggleItem;
    private readonly ToolStripMenuItem _autoStartItem;
    private bool _isRunning = true;

    public TrayApplicationContext()
    {
        var iconPath = Path.Combine(AppContext.BaseDirectory, "Resources", "app.ico");
        var icon = File.Exists(iconPath) ? new Icon(iconPath) : SystemIcons.Application;

        _statusItem = new ToolStripMenuItem("✓ 服务运行中") { Enabled = false };
        _toggleItem = new ToolStripMenuItem("暂停服务");
        _toggleItem.Click += async (_, _) => await ToggleService();

        var openWebItem = new ToolStripMenuItem("打开 Web 界面");
        openWebItem.Click += (_, _) => OpenWebInterface();

        var openDataItem = new ToolStripMenuItem("打开数据目录");
        openDataItem.Click += (_, _) => OpenDataDirectory();

        var reloadDataItem = new ToolStripMenuItem("重载数据");
        reloadDataItem.Click += (_, _) => ReloadData();

        // 设置子菜单
        _autoStartItem = new ToolStripMenuItem("开机自动启动")
        {
            CheckOnClick = true,
            Checked = StartupManager.IsAutoStartEnabled()
        };
        _autoStartItem.Click += (_, _) => ToggleAutoStart();

        var copyApiKeyItem = new ToolStripMenuItem("复制 API Key");
        copyApiKeyItem.Click += (_, _) => CopyApiKey();

        var regenerateApiKeyItem = new ToolStripMenuItem("重新生成 API Key");
        regenerateApiKeyItem.Click += (_, _) => RegenerateApiKey();

        var settingsMenu = new ToolStripMenuItem("设置");
        settingsMenu.DropDownItems.AddRange(new ToolStripItem[]
        {
            _autoStartItem,
            new ToolStripSeparator(),
            copyApiKeyItem,
            regenerateApiKeyItem
        });

        var exitItem = new ToolStripMenuItem("退出");
        exitItem.Click += (_, _) => ExitApp();

        var menu = new ContextMenuStrip { Renderer = new ToolStripSystemRenderer() };
        menu.Items.AddRange(new ToolStripItem[]
        {
            _statusItem,
            new ToolStripSeparator(),
            _toggleItem,
            openWebItem,
            openDataItem,
            reloadDataItem,
            new ToolStripSeparator(),
            settingsMenu,
            new ToolStripSeparator(),
            exitItem
        });

        _trayIcon = new NotifyIcon
        {
            Icon = icon,
            Text = "HyperMark - 网页收藏服务",
            Visible = true,
            ContextMenuStrip = menu
        };

        _trayIcon.MouseClick += (_, e) =>
        {
            if (e.Button == MouseButtons.Left)
                OpenWebInterface();
        };
    }

    private async Task ToggleService()
    {
        if (Program.App == null) return;

        try
        {
            if (_isRunning)
            {
                await Program.App.StopAsync();
                _isRunning = false;

                _toggleItem.Text = "启动服务";
                _statusItem.Text = "⏸ 服务已停止";
                _trayIcon.Text = "HyperMark - 服务已停止";
            }
            else
            {
                await Program.App.StartAsync();
                _isRunning = true;

                _toggleItem.Text = "暂停服务";
                _statusItem.Text = "✓ 服务运行中";
                _trayIcon.Text = "HyperMark - 网页收藏服务";
            }
        }
        catch { }
    }

    private void ToggleAutoStart()
    {
        var current = StartupManager.IsAutoStartEnabled();
        StartupManager.SetAutoStart(!current);
        _autoStartItem.Checked = !current;
    }

    private void CopyApiKey()
    {
        try
        {
            var apiKey = AppConfig.Instance.ApiKey;
            if (string.IsNullOrEmpty(apiKey))
            {
                Debug.WriteLine("API Key 未生成，请先重新生成");
                return;
            }

            Clipboard.SetText(apiKey);
        }
        catch (Exception ex)
        {
            Debug.WriteLine($"复制失败: {ex.Message}");
        }
    }

    private void RegenerateApiKey()
    {
        try
        {
            var newKey = AppConfig.Instance.RegenerateApiKey();
            Clipboard.SetText(newKey);
        }
        catch (Exception ex)
        {
            Debug.WriteLine($"重新生成失败: {ex.Message}");
        }
    }

    private void OpenWebInterface()
    {
        if (!_isRunning) return;
        try
        {
            var url = AppConfig.Instance.Http;
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        }
        catch { }
    }

    private void OpenDataDirectory()
    {
        try
        {
            var dataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                ".hypermark");

            if (!Directory.Exists(dataDir))
                Directory.CreateDirectory(dataDir);

            Process.Start(new ProcessStartInfo(dataDir) { UseShellExecute = true });
        }
        catch { }
    }

    private void ReloadData()
    {
        if (Program.Cache == null) return;
        try
        {
            Program.Cache.Reload();
            Debug.WriteLine("数据已重载");
        }
        catch (Exception ex)
        {
            Debug.WriteLine($"重载数据失败: {ex.Message}");
        }
    }

    private async void ExitApp()
    {
        _trayIcon.Visible = false;
        _trayIcon.Dispose();

        if (Program.App != null)
        {
            try
            {
                await Program.App.StopAsync();
            }
            catch { }
        }

        Application.Exit();
    }
}
