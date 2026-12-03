import * as stylex from '@stylexjs/stylex';
import {VStack, HStack} from '@astryxdesign/core/Stack';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Badge} from '@astryxdesign/core/Badge';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {Divider} from '@astryxdesign/core/Divider';
import {Code} from '@astryxdesign/core/Code';
import {Check, Copy, Eye, EyeOff, RefreshCw} from 'lucide-react';
import type {ProjectRecord} from '../api';

const styles = stylex.create({
  inputFlex: {
    flex: 1,
    minWidth: 0,
  },
  healthGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
    gap: 12,
  },
  healthItem: {
    padding: '12px 14px',
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--color-border)',
    backgroundColor: 'var(--color-background-secondary)',
  },
  badgeWrap: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 8,
  },
});

interface ConnectionViewProps {
  project: ProjectRecord;
  showPassword: boolean;
  onTogglePassword: () => void;
  copiedKey: string | null;
  onCopy: (text: string, key: string, label: string) => void;
  onRegeneratePassword: () => void;
  onSwitchToTools: () => void;
}

export function ConnectionView({
  project,
  showPassword,
  onTogglePassword,
  copiedKey,
  onCopy,
  onRegeneratePassword,
  onSwitchToTools,
}: ConnectionViewProps) {
  const checks = [
    {key: 'protected_resource' as const, title: 'Protected Resource', path: '/.well-known/oauth-protected-resource/mcp'},
    {key: 'authorization_server' as const, title: 'Authorization Server', path: '/.well-known/oauth-authorization-server'},
    {key: 'mcp_auth_guard' as const, title: 'MCP 401 鉴权拦截', path: 'POST /mcp (未携带 Token)'},
  ];

  return (
    <VStack gap={5}>
      <Card padding={5}>
        <VStack gap={4}>
          <HStack vAlign="center" hAlign="space-between" wrap>
            <VStack gap={1}>
              <Heading level={3}>Gemini 连接凭据</Heading>
              <Text type="supporting" color="secondary">
                在 Gemini 自定义连接器中填写 MCP URL，跳转授权页时输入下方密码即可完成绑定。
              </Text>
            </VStack>
            {project.status === 'running' && project.server_pid && (
              <Badge
                variant="neutral"
                label={`MCP #${project.server_pid} · Tunnel #${project.tunnel_pid ?? '-'}`}
              />
            )}
          </HStack>

          <Divider />

          <HStack gap={2} vAlign="end">
            <div {...stylex.props(styles.inputFlex)}>
              <TextInput
                label="MCP Server URL"
                isReadOnly
                value={project.mcp_url || '尚未启动，点击右上角「启动服务」生成公网链接'}
                onChange={() => {}}
              />
            </div>
            <Button
              label={copiedKey === 'url' ? '已复制' : '复制链接'}
              variant={copiedKey === 'url' ? 'secondary' : 'primary'}
              icon={copiedKey === 'url' ? <Check size={15} /> : <Copy size={15} />}
              isDisabled={!project.mcp_url}
              onClick={() => project.mcp_url && onCopy(project.mcp_url, 'url', 'MCP 链接')}
            />
          </HStack>

          <HStack gap={2} vAlign="end">
            <div {...stylex.props(styles.inputFlex)}>
              <TextInput
                label="OAuth 授权密码"
                description="Token 有效期 7 天；本地密码持久保存，重启服务不随机变化。"
                type={showPassword ? 'text' : 'password'}
                isReadOnly
                value={project.oauth_password || ''}
                onChange={() => {}}
              />
            </div>
            <IconButton
              label={showPassword ? '隐藏密码' : '显示密码'}
              tooltip={showPassword ? '隐藏密码' : '显示密码'}
              variant="secondary"
              icon={showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              onClick={onTogglePassword}
            />
            <Button
              label={copiedKey === 'pw' ? '已复制' : '复制密码'}
              variant="secondary"
              icon={copiedKey === 'pw' ? <Check size={15} /> : <Copy size={15} />}
              onClick={() => onCopy(project.oauth_password, 'pw', 'OAuth 密码')}
            />
            <IconButton
              label="重新生成密码"
              tooltip="重新生成密码"
              variant="secondary"
              icon={<RefreshCw size={15} />}
              onClick={onRegeneratePassword}
            />
          </HStack>
        </VStack>
      </Card>

      <Card padding={5}>
        <VStack gap={4}>
          <HStack vAlign="center" hAlign="space-between" wrap>
            <VStack gap={1}>
              <Heading level={3}>公网连通性自检</Heading>
              <Text type="supporting" color="secondary">
                验证 Cloudflare 隧道与 OAuth 2.1 元数据是否能被 Gemini 正常访问。
              </Text>
            </VStack>
            {project.last_health ? (
              <Badge
                variant={project.last_health.ok ? 'success' : 'error'}
                label={project.last_health.ok ? '三项校验全部通过' : '存在异常项'}
              />
            ) : (
              <Badge variant="neutral" label="尚未自检" />
            )}
          </HStack>

          <div {...stylex.props(styles.healthGrid)}>
            {checks.map((item) => {
              const res = project.last_health?.checks?.[item.key];
              const dotVariant = !res ? 'neutral' : res.ok ? 'success' : 'error';
              const statusLabel = !res
                ? '待检测'
                : res.ok
                ? `HTTP ${res.status}`
                : res.error || `HTTP ${res.status ?? 'ERR'}`;
              return (
                <div key={item.key} {...stylex.props(styles.healthItem)}>
                  <VStack gap={2}>
                    <HStack vAlign="center" hAlign="space-between">
                      <Text type="supporting" weight="bold">
                        {item.title}
                      </Text>
                      <StatusDot variant={dotVariant} label={statusLabel} />
                    </HStack>
                    <Code>{item.path}</Code>
                  </VStack>
                </div>
              );
            })}
          </div>
        </VStack>
      </Card>

      <Card padding={5}>
        <VStack gap={3}>
          <HStack vAlign="center" hAlign="space-between" wrap>
            <VStack gap={1}>
              <Heading level={3}>当前开放工具</Heading>
              <Text type="supporting" color="secondary">
                共开放 {(project.allowed_tools || []).length} 项能力，仅限作用于 <Code>{project.path}</Code>。
              </Text>
            </VStack>
            <Button label="调整权限" variant="secondary" size="sm" onClick={onSwitchToTools} />
          </HStack>

          <div {...stylex.props(styles.badgeWrap)}>
            {(project.allowed_tools || []).map((t) => (
              <Badge
                key={t}
                variant={t === 'exec_command' ? 'warning' : 'neutral'}
                label={t}
              />
            ))}
          </div>
        </VStack>
      </Card>
    </VStack>
  );
}
