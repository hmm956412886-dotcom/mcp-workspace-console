import * as stylex from '@stylexjs/stylex';
import {VStack, HStack} from '@astryxdesign/core/Stack';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Switch} from '@astryxdesign/core/Switch';
import {Badge} from '@astryxdesign/core/Badge';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {RefreshCw} from 'lucide-react';

const styles = stylex.create({
  logViewport: {
    height: 'calc(100vh - 300px)',
    minHeight: 360,
    overflowY: 'auto',
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--color-border)',
    backgroundColor: 'var(--color-background-secondary)',
    padding: '12px 14px',
    fontFamily: "ui-monospace, SFMono-Regular, 'Cascadia Code', Consolas, monospace",
    fontSize: 12,
    lineHeight: 1.65,
  },
  logLine: {
    display: 'flex',
    gap: 10,
    alignItems: 'baseline',
    paddingTop: 2,
    paddingBottom: 2,
    wordBreak: 'break-all',
  },
});

interface LogEntry {
  src: 'MCP' | 'TUNNEL';
  line: string;
}

interface LogsViewProps {
  logTab: 'all' | 'mcp' | 'tunnel';
  onLogTabChange: (tab: 'all' | 'mcp' | 'tunnel') => void;
  autoLogs: boolean;
  onAutoLogsChange: (v: boolean) => void;
  entries: LogEntry[];
  onRefresh: () => void;
}

export function LogsView({
  logTab,
  onLogTabChange,
  autoLogs,
  onAutoLogsChange,
  entries,
  onRefresh,
}: LogsViewProps) {
  return (
    <Card padding={5}>
      <VStack gap={4}>
        <HStack vAlign="center" hAlign="space-between" wrap gap={3}>
          <VStack gap={0}>
            <Heading level={3}>实时运行日志</Heading>
            <Text type="supporting" color="secondary">
              查看当前项目的 MCP 请求记录与 Cloudflare 隧道状态。
            </Text>
          </VStack>

          <HStack gap={3} vAlign="center" wrap>
            <SegmentedControl
              label="日志来源筛选"
              size="sm"
              value={logTab}
              onChange={(v) => onLogTabChange(v as 'all' | 'mcp' | 'tunnel')}
            >
              <SegmentedControlItem value="all" label="全部" />
              <SegmentedControlItem value="mcp" label="MCP 服务" />
              <SegmentedControlItem value="tunnel" label="Tunnel 隧道" />
            </SegmentedControl>

            <Switch
              label="自动刷新"
              value={autoLogs}
              onChange={(v) => onAutoLogsChange(v)}
            />

            <IconButton
              label="立即刷新日志"
              tooltip="立即刷新日志"
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={14} />}
              onClick={onRefresh}
            />
          </HStack>
        </HStack>

        <div {...stylex.props(styles.logViewport)}>
          {entries.length === 0 ? (
            <Text type="supporting" color="secondary">
              暂无日志输出，启动项目服务后将在此实时显示。
            </Text>
          ) : (
            entries.map((entry, idx) => (
              <div key={idx} {...stylex.props(styles.logLine)}>
                <Badge
                  variant={entry.src === 'MCP' ? 'info' : 'neutral'}
                  label={entry.src}
                />
                <span>{entry.line}</span>
              </div>
            ))
          )}
        </div>
      </VStack>
    </Card>
  );
}
