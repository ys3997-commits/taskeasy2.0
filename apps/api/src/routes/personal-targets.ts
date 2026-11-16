import { Router } from "express";
import {
  createPersonalTargetsSchema,
  personalTargetListQuerySchema,
  updatePersonalTargetSchema,
} from "@rajshree/shared";
import { z } from "zod";
import { sendError } from "../lib/errors";
import { invalidateCachePrefix } from "../lib/response-cache";
import { AuthedRequest, requireAuth, requirePasswordChanged } from "../middleware/auth";
import {
  createPersonalTargets,
  listPersonalTargets,
  updatePersonalTarget,
} from "../services/personal-targets";

const router = Router();

router.use(requireAuth, requirePasswordChanged);

function bustDashboard() {
  invalidateCachePrefix("dashboard:");
}

router.get("/", async (req: AuthedRequest, res) => {
  try {
    const query = personalTargetListQuerySchema.parse(req.query);
    const data = await listPersonalTargets(req.user!.id, query.status);
    res.json({ data });
  } catch (err) {
    sendError(res, err);
  }
});

router.post("/", async (req: AuthedRequest, res) => {
  try {
    const body = createPersonalTargetsSchema.parse(req.body);
    const data = await createPersonalTargets(req.user!.id, body.tasks);
    bustDashboard();
    res.status(201).json({ data });
  } catch (err) {
    sendError(res, err);
  }
});

router.patch("/:id", async (req: AuthedRequest, res) => {
  try {
    const id = z.string().uuid().parse(req.params.id);
    const body = updatePersonalTargetSchema.parse(req.body);
    const target = await updatePersonalTarget(req.user!.id, id, body);
    bustDashboard();
    res.json({ target });
  } catch (err) {
    sendError(res, err);
  }
});

export default router;
