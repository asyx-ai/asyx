'use strict';
const { createAgent } = require('./create.js');
const { createService, listServices, askAsService } = require('./service.js');
const { computerStatus } = require('./status.js');
const { AsyxAgentError } = require('./errors.js');
module.exports = { createAgent, createService, listServices, askAsService, computerStatus, AsyxAgentError };
