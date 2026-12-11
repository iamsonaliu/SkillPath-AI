import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RoadmapDetail from './RoadmapDetail';
import * as api from '../../services/roadmapService';

jest.mock('../../services/roadmapService');
jest.mock('html-to-image', () => ({ toPng: jest.fn() }));

const node = (nodeId, order, over = {}) => ({
  nodeId, topicId: nodeId, title: `Topic ${nodeId}`, description: '', order, week: 1, estHours: 2, difficulty: 'easy',
  prerequisites: [], status: 'pending', addedBy: 'initial', reason: '', ...over,
});
const roadmap = (over = {}) => ({
  id: 'r1', roadmapKey: 'k', version: 1, isActive: true, mode: 'static', goal: 'SDE placement', level: 'beginner',
  hoursPerWeek: 10, targetWeeks: null, knownTopicIds: [], totalEstHours: 4, refinedFromVersion: null,
  refinementReason: '', generation: { provider: 'none', usedFallback: false, validationErrors: [] },
  nodes: [node('a', 1), node('b', 2, { prerequisites: ['a'] })],
  progress: { progressPercent: 0 }, ...over,
});
const meta = (version, over = {}) => ({ id: `r${version}`, version, mode: 'static', isActive: true, counts: { totalNodes: 2 }, refinementReason: '', ...over });

beforeEach(() => {
  jest.resetAllMocks();
  api.getRoadmap.mockResolvedValue(roadmap());
  api.listVersions.mockResolvedValue([meta(1)]);
});

test('shows the roadmap and updates a node status through the API', async () => {
  api.setNodeStatus.mockResolvedValue({});
  render(<RoadmapDetail id="r1" onBack={() => {}} />);
  userEvent.click(await screen.findByRole('button', { name: /Topic a, pending/ }));
  userEvent.click(await screen.findByRole('button', { name: 'Done' }));
  await waitFor(() => expect(api.setNodeStatus).toHaveBeenCalledWith('r1', 'a', 'done'));
});

test('refine with changes shows the summary and loads the new version', async () => {
  api.refineRoadmap.mockResolvedValue({
    changed: true,
    roadmap: roadmap({ id: 'r2', version: 2, mode: 'refined', refinedFromVersion: 1, refinementReason: 'Inserted 1 prerequisite topic' }),
    diff: { inserted: ['n-x'], skipped: [], reordered: [], revisits: [] },
  });
  const onChanged = jest.fn();
  render(<RoadmapDetail id="r1" onBack={() => {}} onChanged={onChanged} />);
  userEvent.click(await screen.findByRole('button', { name: /Refine from my progress/ }));
  const status = await screen.findByText(/Created version 2/);
  expect(within(status.closest('[role=status]')).getByText(/Inserted: 1/)).toBeTruthy();
  expect(api.refineRoadmap).toHaveBeenCalledWith('r1', { useLlmForWording: false });
  expect(onChanged).toHaveBeenCalledWith('r2');
});

test('refine with nothing to change says so and creates no version', async () => {
  api.refineRoadmap.mockResolvedValue({ changed: false, roadmap: roadmap(), diff: {} });
  render(<RoadmapDetail id="r1" onBack={() => {}} />);
  userEvent.click(await screen.findByRole('button', { name: /Refine from my progress/ }));
  expect(await screen.findByText(/No changes/)).toBeTruthy();
});

test('a server error from refine is shown, not swallowed', async () => {
  api.refineRoadmap.mockRejectedValue(new Error('Refinement discarded; your roadmap was not changed.'));
  render(<RoadmapDetail id="r1" onBack={() => {}} />);
  userEvent.click(await screen.findByRole('button', { name: /Refine from my progress/ }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/not changed/);
});

test('AI fallback is shown honestly', async () => {
  api.getRoadmap.mockResolvedValue(roadmap({ mode: 'llm', generation: { provider: 'none', usedFallback: true, validationErrors: ['LLM unavailable: no key'] } }));
  render(<RoadmapDetail id="r1" onBack={() => {}} />);
  expect((await screen.findByRole('status')).textContent).toMatch(/could not produce a valid roadmap.*no key/);
});

test('older versions are read-only and cannot be refined', async () => {
  api.getRoadmap.mockResolvedValue(roadmap({ isActive: false }));
  api.listVersions.mockResolvedValue([meta(1, { isActive: false }), meta(2)]);
  render(<RoadmapDetail id="r1" onBack={() => {}} />);
  expect((await screen.findByRole('button', { name: /Refine from my progress/ })).disabled).toBe(true);
  userEvent.click(screen.getByRole('button', { name: /Topic a, pending/ }));
  expect(screen.getAllByText(/older version/i).length).toBeGreaterThanOrEqual(2);
  expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
});

test('compare tab lists added topics with their reasons', async () => {
  api.listVersions.mockResolvedValue([meta(1, { isActive: false }), meta(2, { mode: 'refined' })]);
  api.getVersion.mockImplementation(async (id, v) =>
    v === 1 ? roadmap() : roadmap({ version: 2, refinementReason: 'Inserted 1 prerequisite topic', nodes: [node('p', 1, { addedBy: 'refinement', reason: 'Prerequisite gap: X' }), node('a', 2), node('b', 3)] }));
  render(<RoadmapDetail id="r1" onBack={() => {}} />);
  userEvent.click(await screen.findByRole('tab', { name: /Versions/ }));
  expect(await screen.findByText(/Prerequisite gap: X/)).toBeTruthy();
});
