/**
 * 云崽适配器 - 配置管理
 */

import { existsSync, readFileSync, statSync } from 'fs';
import path from 'path';
import YAML from 'yaml';
import { appConfig } from '../store.js';
import { getYunzaiConfigDir } from './paths.js';
import { YunzaiConfig, YunzaiPermissionConfig } from './types.js';

/** 配置存储 */
let yunzaiConfig: YunzaiConfig = {
  master: {},
  masterQQ: [],
  adminQQ: [],
  group: {},
  other: {},
};

const permissionConfig: YunzaiPermissionConfig = {
  masterIds: [],
  adminIds: [],
};

/**
 * 配置管理器 - 模拟云崽的 cfg
 */
export const cfg = {
  /** 获取群配置 */
  getGroup(bot_id: string = '', group_id: string = ''): Record<string, any> {
    const defaultConfig = {
      botAlias: [],
      onlyReplyAt: 0,
      groupCD: 0,
      singleCD: 0,
      enable: [],
      disable: [],
    };

    const groupKey = group_id ? `${bot_id}:${group_id}` : '';
    const botDefaultKey = bot_id ? `${bot_id}:default` : '';

    return {
      ...defaultConfig,
      ...(yunzaiConfig.group['default'] || {}),
      ...(yunzaiConfig.group[botDefaultKey] || {}),
      ...(yunzaiConfig.group[group_id] || {}),
      ...(yunzaiConfig.group[groupKey] || {}),
    };
  },

  /** 获取其他配置 */
  getOther(): Record<string, any> {
    return {
      masterQQ: yunzaiConfig.masterQQ,
      adminQQ: yunzaiConfig.adminQQ,
      blackUser: [],
      whiteUser: [],
      blackGroup: [],
      whiteGroup: [],
      ...yunzaiConfig.other,
    };
  },

  /** 获取主人账号映射 */
  get master(): Record<string, string[]> {
    return yunzaiConfig.master;
  },

  /** 获取主人QQ列表 */
  get masterQQ(): string[] {
    return yunzaiConfig.masterQQ;
  },

  /** 获取机器人账号列表 */
  get uin(): string[] {
    return Object.keys(yunzaiConfig.master);
  },

  /** 读取出厂默认配置 config/default_config/<name>.yaml */
  getdefSet(name: string): Record<string, any> {
    return readYamlConfig('default_config', name);
  },

  /**
   * 读取用户配置 config/config/<name>.yaml。
   * 内存里已有同名配置时优先返回内存值（例如运行时改过的权限）。
   */
  getConfig(name: string): Record<string, any> {
    const inMemory = yunzaiConfig[name as keyof YunzaiConfig];
    if (inMemory && Object.keys(inMemory).length > 0) return inMemory as Record<string, any>;
    return readYamlConfig('config', name);
  },

  /** 读取任意 yaml，对齐云崽的 cfg.getYaml(type, name) */
  getYaml(type: string, name: string): Record<string, any> {
    return readYamlConfig(type === 'defSet' ? 'default_config' : 'config', name);
  },

  /** cfg.bot —— 少数插件会读 cfg.bot.skip_login 之类的字段 */
  get bot(): Record<string, any> {
    return readYamlConfig('config', 'bot');
  },

  /** 获取所有配置 */
  getAllCfg(name: string): Record<string, any> {
    return {
      ...this.getdefSet(name),
      ...this.getConfig(name),
    };
  },
};

/** YAML 配置缓存，按 mtime 失效 */
const yamlCache = new Map<string, { mtimeMs: number; data: Record<string, any> }>();

/**
 * 读取 `<yunzaiRoot>/config/<dir>/<name>.yaml`。
 *
 * 旧实现的 `getdefSet` 直接 `return {}`，`getConfig` 只索引一个 5 键的
 * 内存对象，等于云崽的整套 YAML 配置体系完全缺失。
 */
function readYamlConfig(dir: string, name: string): Record<string, any> {
  try {
    const file = path.join(getYunzaiConfigDir(), dir, `${name.replace(/\.ya?ml$/, '')}.yaml`);
    if (!existsSync(file)) return {};

    const mtimeMs = statSync(file).mtimeMs;
    const cached = yamlCache.get(file);
    if (cached && cached.mtimeMs === mtimeMs) return cached.data;

    const data = (YAML.parse(readFileSync(file, 'utf-8')) as Record<string, any>) || {};
    yamlCache.set(file, { mtimeMs, data });
    return data;
  } catch {
    // 配置文件损坏时不应让整个消息处理挂掉
    return {};
  }
}

/** 清空 YAML 缓存（测试与热重载用） */
export function clearYamlCache(): void {
  yamlCache.clear();
}

/**
 * 设置云崽配置
 */
export function setYunzaiConfig(config: Partial<YunzaiConfig>): void {
  yunzaiConfig = { ...yunzaiConfig, ...config };
}

/**
 * 获取云崽配置
 */
export function getYunzaiConfig(): YunzaiConfig {
  return { ...yunzaiConfig };
}

/**
 * 初始化配置（从环境变量或appConfig）
 */
export function initYunzaiConfig(): void {
  const masterEnv = process.env.YUNZAI_MASTER || process.env.MASTER || '';
  const masterQQEnv = process.env.YUNZAI_MASTER_QQ || process.env.MASTER_QQ || '';
  const adminQQEnv = process.env.YUNZAI_ADMIN_QQ || process.env.ADMIN_QQ || '';

  const master: Record<string, string[]> = {};
  if (masterEnv) {
    masterEnv.split(',').forEach((item) => {
      const [botId, userId] = item.split(':');
      if (botId && userId) {
        if (!master[botId]) master[botId] = [];
        master[botId].push(userId);
      }
    });
  }

  // 从 config/config/*.yaml 载入群配置与其他配置
  const groupYaml = readYamlConfig('config', 'group');
  const otherYaml = readYamlConfig('config', 'other');

  yunzaiConfig = {
    master,
    masterQQ: masterQQEnv
      ? masterQQEnv
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean)
      : [],
    adminQQ: adminQQEnv
      ? adminQQEnv
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean)
      : [],
    group: groupYaml,
    other: otherYaml,
  };

  // other.yaml 里的 masterQQ 也计入主人
  if (Array.isArray(otherYaml.masterQQ) && otherYaml.masterQQ.length > 0) {
    yunzaiConfig.masterQQ = Array.from(
      new Set([...yunzaiConfig.masterQQ, ...otherYaml.masterQQ.map(String)]),
    );
  }

  if (appConfig.yunzaiPermission) {
    if (appConfig.yunzaiPermission.masterIds) {
      yunzaiConfig.masterQQ = appConfig.yunzaiPermission.masterIds;
    }
    if (appConfig.yunzaiPermission.adminIds) {
      yunzaiConfig.adminQQ = appConfig.yunzaiPermission.adminIds;
    }
  }
}

// ==================== 权限管理 ====================

export function setPermissionConfig(config: Partial<YunzaiPermissionConfig>): void {
  if (config.masterIds) {
    permissionConfig.masterIds = config.masterIds;
  }
  if (config.adminIds) {
    permissionConfig.adminIds = config.adminIds;
  }
}

export function getPermissionConfig(): YunzaiPermissionConfig {
  return { ...permissionConfig };
}

export function addMaster(userId: string): void {
  if (!permissionConfig.masterIds.includes(userId)) {
    permissionConfig.masterIds.push(userId);
  }
}

export function removeMaster(userId: string): void {
  permissionConfig.masterIds = permissionConfig.masterIds.filter((id) => id !== userId);
}

export function addAdmin(userId: string): void {
  if (!permissionConfig.adminIds.includes(userId)) {
    permissionConfig.adminIds.push(userId);
  }
}

export function removeAdmin(userId: string): void {
  permissionConfig.adminIds = permissionConfig.adminIds.filter((id) => id !== userId);
}

export function isMaster(userId: string): boolean {
  return permissionConfig.masterIds.includes(userId) || yunzaiConfig.masterQQ.includes(userId);
}

export function isAdmin(userId: string): boolean {
  return (
    isMaster(userId) ||
    permissionConfig.adminIds.includes(userId) ||
    yunzaiConfig.adminQQ.includes(userId)
  );
}
