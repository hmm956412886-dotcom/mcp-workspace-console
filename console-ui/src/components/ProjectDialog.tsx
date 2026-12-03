import {useEffect, useState} from 'react';
import {Dialog} from '@astryxdesign/core/Dialog';
import {VStack, HStack} from '@astryxdesign/core/Stack';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Switch} from '@astryxdesign/core/Switch';
import {Divider} from '@astryxdesign/core/Divider';
import {Banner} from '@astryxdesign/core/Banner';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {FolderOpen} from 'lucide-react';
import {api} from '../api';

interface ProjectDialogProps {
  isOpen: boolean;
  initialMode: 'existing' | 'create';
  onClose: () => void;
  onCreated: (projectId: string, projectName: string) => void;
}

export function ProjectDialog({isOpen, initialMode, onClose, onCreated}: ProjectDialogProps) {
  const [mode, setMode] = useState<'existing' | 'create'>(initialMode);
  const [name, setName] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [parentPath, setParentPath] = useState('D:\\');
  const [enableExec, setEnableExec] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setName('');
      setFolderPath('');
      setParentPath('D:\\');
      setEnableExec(false);
      setError('');
    }
  }, [isOpen, initialMode]);

  const handleBrowse = async () => {
    try {
      const startDir = mode === 'existing' ? folderPath || 'D:\\' : parentPath || 'D:\\';
      const res = await api.pickFolder(startDir);
      if (!res.cancelled && res.path) {
        if (mode === 'existing') {
          setFolderPath(res.path);
          if (!name.trim()) {
            const parts = res.path.replace(/[\\/]+$/, '').split(/[\\/]/);
            setName(parts[parts.length - 1] || '');
          }
        } else {
          setParentPath(res.path);
        }
      }
    } catch (e: any) {
      setError(e?.message || '打开文件夹选择器失败');
    }
  };

  const handleSubmit = async () => {
    setError('');
    setSubmitting(true);
    try {
      const payload =
        mode === 'existing'
          ? {mode: 'existing', path: folderPath.trim(), name: name.trim(), enable_exec: enableExec}
          : {mode: 'create', parent_path: parentPath.trim(), name: name.trim(), enable_exec: enableExec};
      const res = await api.createProject(payload);
      onCreated(res.project.id, res.project.name);
      onClose();
    } catch (e: any) {
      setError(e?.message || '创建项目失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      width={520}
      padding={5}
      purpose="form"
    >
      <VStack gap={4}>
        <VStack gap={1}>
          <Heading level={3}>{mode === 'existing' ? '添加已有本地项目' : '新建本地项目目录'}</Heading>
          <Text type="supporting" color="secondary">
            每个项目将自动分配独立本地端口与独立 Cloudflare 隧道链接。
          </Text>
        </VStack>

        <SegmentedControl
          label="项目创建方式"
          value={mode}
          layout="fill"
          onChange={(v) => setMode(v as 'existing' | 'create')}
        >
          <SegmentedControlItem value="existing" label="添加已有目录" />
          <SegmentedControlItem value="create" label="新建项目目录" />
        </SegmentedControl>

        {mode === 'existing' ? (
          <VStack gap={3}>
            <HStack gap={2} vAlign="end">
              <div style={{flex: 1, minWidth: 0}}>
                <TextInput
                  label="本地项目路径"
                  isRequired
                  value={folderPath}
                  onChange={(v) => setFolderPath(typeof v === 'string' ? v : (v as any)?.target?.value ?? '')}
                  placeholder="例如：D:\my-project"
                />
              </div>
              <Button
                label="浏览"
                variant="secondary"
                icon={<FolderOpen size={15} />}
                onClick={handleBrowse}
              />
            </HStack>
            <TextInput
              label="显示名称"
              isOptional
              value={name}
              onChange={(v) => setName(typeof v === 'string' ? v : (v as any)?.target?.value ?? '')}
              placeholder="默认使用目录名"
            />
          </VStack>
        ) : (
          <VStack gap={3}>
            <HStack gap={2} vAlign="end">
              <div style={{flex: 1, minWidth: 0}}>
                <TextInput
                  label="父目录"
                  isRequired
                  value={parentPath}
                  onChange={(v) => setParentPath(typeof v === 'string' ? v : (v as any)?.target?.value ?? '')}
                  placeholder="例如：D:\Projects"
                />
              </div>
              <Button
                label="选择"
                variant="secondary"
                icon={<FolderOpen size={15} />}
                onClick={handleBrowse}
              />
            </HStack>
            <TextInput
              label="新项目文件夹名称"
              isRequired
              value={name}
              onChange={(v) => setName(typeof v === 'string' ? v : (v as any)?.target?.value ?? '')}
              placeholder="例如：my-next-app"
            />
          </VStack>
        )}

        <Divider />

        <Switch
          label="允许命令执行（exec_command）"
          description="默认关闭；开启后 Gemini 可在该项目目录内执行终端命令"
          value={enableExec}
          onChange={(checked) => setEnableExec(checked)}
        />

        {error && <Banner status="error" title="无法保存" description={error} />}

        <HStack gap={2} hAlign="end">
          <Button label="取消" variant="secondary" onClick={onClose} isDisabled={submitting} />
          <Button
            label={mode === 'existing' ? '添加项目' : '创建并加入'}
            variant="primary"
            isLoading={submitting}
            onClick={handleSubmit}
          />
        </HStack>
      </VStack>
    </Dialog>
  );
}
