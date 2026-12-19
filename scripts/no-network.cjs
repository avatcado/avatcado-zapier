"use strict";

// Preloaded only by offline CLI and test subprocesses. npm installation and the
// explicit loopback verification are separate steps.
const { Socket } = require("node:net");
Socket.prototype.connect = function rejectNetwork() {
  throw new Error("Network connections are disabled during local Zapier checks.");
};
