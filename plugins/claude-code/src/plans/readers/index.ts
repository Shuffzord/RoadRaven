import type { PlanReader } from "../types";
import { backlogReader } from "./backlog";
import { bmadReader } from "./bmad";
import { checklistReader } from "./checklist";
import { gsdReader } from "./gsd";
import { specKitReader } from "./spec-kit";
import { taskMasterReader } from "./task-master";

/** In claiming order: plain checklists take only what no tool's reader claims. */
export const readers: readonly PlanReader[] = [
	specKitReader,
	gsdReader,
	bmadReader,
	taskMasterReader,
	backlogReader,
	checklistReader,
];
