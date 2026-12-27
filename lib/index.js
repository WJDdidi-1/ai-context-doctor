'use strict';

// Public entry point for programmatic callers (other tools, agents, tests).
// The CLI in bin/ is a thin printer on top of these.
const { scanRepository, buildReport, scanLevels, classifyPath, evidenceForPath, explainPath, estimateTokens } = require('./scan');
const { isSecretLikeFile, isTemplateFile, formatBytes, statusFor, scoreNoise, noiseCategory, CATEGORY_WEIGHTS, LOCKFILES, isDeploymentScript, isDocumentationPath, SCRIPT_EXTENSIONS, isHandWrittenCode, HAND_WRITTEN_EXTENSIONS, DOCUMENTATION_EXTENSIONS } = require('./rules');
const { writeAiignore, planAiignore, withheldSuggestions, matchesAiignore, parseRules } = require('./aiignore');
const { LEVELS, DEFAULT_LEVEL, BINARY_CATEGORY, levelFor, levelBlocksCategory } = require('./levels');
const { contextScore, DIMENSIONS, isBinaryPath } = require('./score');
const { POLICY_FILE, readPolicy, writePolicy } = require('./policy');

module.exports = {
  scanRepository,
  buildReport,
  scanLevels,
  classifyPath,
  evidenceForPath,
  explainPath,
  estimateTokens,
  isSecretLikeFile,
  isTemplateFile,
  formatBytes,
  statusFor,
  isDeploymentScript,
  isDocumentationPath,
  SCRIPT_EXTENSIONS,
  isHandWrittenCode,
  HAND_WRITTEN_EXTENSIONS,
  DOCUMENTATION_EXTENSIONS,
  writeAiignore,
  planAiignore,
  matchesAiignore,
  parseRules,
  scoreNoise,
  noiseCategory,
  CATEGORY_WEIGHTS,
  LOCKFILES,
  LEVELS,
  DEFAULT_LEVEL,
  BINARY_CATEGORY,
  levelFor,
  levelBlocksCategory,
  contextScore,
  DIMENSIONS,
  isBinaryPath,
  POLICY_FILE,
  readPolicy,
  writePolicy
};
