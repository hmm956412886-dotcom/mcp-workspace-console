using System;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

internal static class NativeFolderPicker
{
    private const uint PickFoldersFlag = 0x20;
    private const uint ForceFileSystemFlag = 0x40;

    internal static string Show(IWin32Window owner, string title)
    {
        try
        {
            using (var dlg = new OpenFileDialog())
            {
                dlg.Title = title;
                dlg.CheckFileExists = false;
                dlg.CheckPathExists = true;
                dlg.ValidateNames = false;
                dlg.AutoUpgradeEnabled = true;

                var winFormsAsm = typeof(FileDialog).Assembly;
                var createMethod = typeof(OpenFileDialog).GetMethod(
                    "CreateVistaDialog",
                    BindingFlags.Instance | BindingFlags.NonPublic
                );
                if (createMethod != null)
                {
                    object vistaDlg = createMethod.Invoke(dlg, null);
                    var onBefore = typeof(FileDialog).GetMethod(
                        "OnBeforeVistaDialog",
                        BindingFlags.Instance | BindingFlags.NonPublic
                    );
                    if (onBefore != null) onBefore.Invoke(dlg, new object[] { vistaDlg });

                    var getOpts = typeof(FileDialog).GetMethod(
                        "GetOptions",
                        BindingFlags.Instance | BindingFlags.NonPublic
                    );
                    uint opts = getOpts != null ? Convert.ToUInt32(getOpts.Invoke(dlg, null)) : 0u;
                    opts |= PickFoldersFlag | ForceFileSystemFlag;

                    var fileDialogType = winFormsAsm.GetType("System.Windows.Forms.FileDialogNative+IFileDialog");
                    var setOpts = fileDialogType.GetMethod("SetOptions");
                    setOpts.Invoke(vistaDlg, new object[] { opts });

                    var showMethod = fileDialogType.GetMethod("Show");
                    int hr = (int)showMethod.Invoke(vistaDlg, new object[] { owner != null ? owner.Handle : IntPtr.Zero });
                    if (hr == 0)
                    {
                        var getResult = fileDialogType.GetMethod("GetResult");
                        object[] resArgs = new object[1];
                        getResult.Invoke(vistaDlg, resArgs);
                        object shellItem = resArgs[0];
                        var shellItemType = winFormsAsm.GetType("System.Windows.Forms.FileDialogNative+IShellItem");
                        var getDisplay = shellItemType.GetMethod("GetDisplayName");
                        object[] nameArgs = new object[] { 0x80058000u, null }; // SIGDN_FILESYSPATH
                        getDisplay.Invoke(shellItem, nameArgs);
                        return Convert.ToString(nameArgs[1]) ?? "";
                    }
                    return "";
                }
            }
        }
        catch
        {
            // Fallback to modern OpenFileDialog if internal reflection differs
            using (var fallback = new OpenFileDialog())
            {
                fallback.Title = title;
                fallback.CheckFileExists = false;
                fallback.ValidateNames = false;
                fallback.FileName = "选择此文件夹";
                if (fallback.ShowDialog(owner) == DialogResult.OK)
                {
                    return Path.GetDirectoryName(fallback.FileName) ?? "";
                }
            }
        }
        return "";
    }
}
