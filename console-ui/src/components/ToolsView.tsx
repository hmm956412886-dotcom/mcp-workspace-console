import * as stylex from '@stylexjs/stylex';
import {VStack, HStack} from '@astryxdesign/core/Stack';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {Button} from '@astryxdesign/core/Button';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Switch} from '@astryxdesign/core/Switch';
import {Divider} from '@astryxdesign/core/Divider';
import {Code} from '@astryxdesign/core/Code';
import type {ProjectRecord, ToolSpec} from '../api';

const styles = stylex.create({
  groupGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
    gap: 16,
  },
  toolRow: {
    paddingTop: 8,
    paddingBottom: 8,
  },
});

const GROUP_LABELS: Record<ToolSpec['group'], {title: string; desc: string}> = {
  read: {title: '文件读取与检索', desc: '只读查看目录结构、文件内容与图片'},
  write: {title: '文件编辑', desc: '在项目目录内应用补丁或修改文件'},
  git: {title: 'Git 只读检查', desc: '查看状态、差异、提交历史与逐行归属'},
  exec: {title: '终端命令执行', desc: '高权限能力：在工作区内运行命令行进程'},
};

interface ToolsViewProps {
  project: ProjectRecord;
  toolCatalog: ToolSpec[];
  execEnabled: boolean;
  onToggleTool: (toolId: string, enabled: boolean) => void;
  onPreset: (preset: 'files' | 'git' | 'exec') => void;
}

export function ToolsView({
  project,
  toolCatalog,
  execEnabled,
  onToggleTool,
  onPreset,
}: ToolsViewProps) {
  const groups: ToolSpec['group'][] = ['read', 'write', 'git', 'exec'];
  const enabledSet = new Set(project.allowed_tools || []);

  return (
    <VStack gap={5}>
      <HStack vAlign="center" hAlign="space-between" wrap gap={3}>
        <VStack gap={1}>
          <HStack gap={2} vAlign="center">
            <Heading level={3}>工具权限矩阵</Heading>
            <Badge variant="neutral" label={`${enabledSet.size} / ${toolCatalog.length}`} />
          </HStack>
          <Text type="supporting" color="secondary">
            每个项目独立配置暴露给 Gemini 的 MCP 工具；运行中的项目修改权限后需点击「重启」生效。
          </Text>
        </VStack>

        <HStack gap={2} wrap>
          <Button label="仅文件读写" variant="secondary" size="sm" onClick={() => onPreset('files')} />
          <Button label="文件 + Git" variant="secondary" size="sm" onClick={() => onPreset('git')} />
          <Button label="全开（含命令执行）" variant="primary" size="sm" onClick={() => onPreset('exec')} />
        </HStack>
      </HStack>

      {execEnabled && (
        <Banner
          status="warning"
          title="已开启命令执行权限（exec_command）"
          description="Windows 缺少 Linux Landlock 文件系统硬隔离，开启后 Gemini 可在本机当前项目环境中执行 Shell 命令，请仅对可信会话开放。"
        />
      )}

      <div {...stylex.props(styles.groupGrid)}>
        {groups.map((grp) => {
          const items = toolCatalog.filter((t) => t.group === grp);
          const meta = GROUP_LABELS[grp];
          return (
            <Card key={grp} padding={5}>
              <VStack gap={3}>
                <HStack vAlign="center" hAlign="space-between">
                  <VStack gap={0}>
                    <Heading level={4}>{meta.title}</Heading>
                    <Text type="supporting" color="secondary">
                      {meta.desc}
                    </Text>
                  </VStack>
                  {grp === 'exec' && <Badge variant="warning" label="高权限" />}
                </HStack>

                <Divider />

                <VStack gap={2}>
                  {items.map((tool) => {
                    const checked = enabledSet.has(tool.id);
                    return (
                      <div key={tool.id} {...stylex.props(styles.toolRow)}>
                        <HStack vAlign="start" hAlign="space-between" gap={3}>
                          <VStack gap={1} style={{flex: 1, minWidth: 0}}>
                            <HStack gap={2} vAlign="center" wrap>
                              <Text type="body" weight="bold">
                                {tool.label}
                              </Text>
                              <Code>{tool.id}</Code>
                            </HStack>
                            <Text type="supporting" color="secondary">
                              {tool.desc}
                            </Text>
                          </VStack>
                          <Switch
                            label={tool.label}
                            isLabelHidden
                            value={checked}
                            onChange={(next) => onToggleTool(tool.id, next)}
                          />
                        </HStack>
                      </div>
                    );
                  })}
                </VStack>
              </VStack>
            </Card>
          );
        })}
      </div>
    </VStack>
  );
}
