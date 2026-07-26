import { Express } from 'express';
import { buildStatisticsSnapshot } from '../../core/store.js';

export function registerStatisticsRoutes(app: Express) {
  app.get('/api/statistics', (_req, res) => {
    res.json({
      snapshot: buildStatisticsSnapshot(),
    });
  });

  // 前端 useStatistics 与文档写的都是这个路径，此前它并不存在，
  // 统计页一直在打 404
  app.get('/api/statistics/snapshot', (_req, res) => {
    res.json(buildStatisticsSnapshot());
  });
}
