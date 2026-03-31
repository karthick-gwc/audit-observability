"use strict";
/**
 * observability/index.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Central export barrel — import everything from one place.
 *
 * Usage:
 *   import { observabilityMiddleware, attachDbObservability, logger } from './observability';
 * ─────────────────────────────────────────────────────────────────────────────
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateHealthStatus = exports.startSystemMetrics = exports.createChildLogger = exports.logger = exports.trackedQuery = exports.attachDbObservability = exports.observabilityMiddleware = void 0;
var middleware_1 = require("./middleware");
Object.defineProperty(exports, "observabilityMiddleware", { enumerable: true, get: function () { return middleware_1.observabilityMiddleware; } });
var dbHooks_1 = require("./dbHooks");
Object.defineProperty(exports, "attachDbObservability", { enumerable: true, get: function () { return dbHooks_1.attachDbObservability; } });
Object.defineProperty(exports, "trackedQuery", { enumerable: true, get: function () { return dbHooks_1.trackedQuery; } });
var logger_1 = require("./logger");
Object.defineProperty(exports, "logger", { enumerable: true, get: function () { return logger_1.logger; } });
Object.defineProperty(exports, "createChildLogger", { enumerable: true, get: function () { return logger_1.createChildLogger; } });
var systemMetrics_1 = require("./systemMetrics");
Object.defineProperty(exports, "startSystemMetrics", { enumerable: true, get: function () { return systemMetrics_1.startSystemMetrics; } });
Object.defineProperty(exports, "updateHealthStatus", { enumerable: true, get: function () { return systemMetrics_1.updateHealthStatus; } });
__exportStar(require("./metrics"), exports);
//# sourceMappingURL=index.js.map