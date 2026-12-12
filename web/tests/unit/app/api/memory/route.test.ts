/**
 * @jest-environment node
 */
import { GET } from '@/app/api/memory/route';
import { getSession } from '@/lib/server/session';
import { createTopicRepository } from '@nagiyu/livetalk-core';
import type { SelfFactEntity, TopicEntity, TopicRepository } from '@nagiyu/livetalk-core';
import { decodeSelfFactId } from '@/lib/memory/memory-id';

jest.mock('@/lib/server/session', () => ({ getSession: jest.fn() }));
jest.mock('@nagiyu/livetalk-core', () => ({
  ...jest.requireActual('@nagiyu/livetalk-core'),
  createTopicRepository: jest.fn(),
}));

const mockGetSession = getSession as jest.MockedFunction<typeof getSession>;
const mockGetTopicRepository = createTopicRepository as jest.MockedFunction<
  typeof createTopicRepository
>;

const session = {
  user: {
    id: 'u1',
    email: 'u@example.com',
    name: 'U',
    roles: [],
  },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeTopic = (over: Partial<TopicEntity> = {}): TopicEntity => ({
  userId: 'u1',
  characterId: 'hiyori',
  topicId: 't1',
  subject: '好きな食べ物',
  canonicalSummary: '',
  category: 'preference',
  care: 1,
  embedding: [],
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const makeFact = (over: Partial<SelfFactEntity> = {}): SelfFactEntity => ({
  userId: 'u1',
  characterId: 'hiyori',
  topicId: 't1',
  factId: 'f1',
  text: 'カレーが好き',
  provenance: '',
  createdAt: 1,
  ...over,
});

const makeRepo = (over: Partial<TopicRepository> = {}): TopicRepository =>
  ({
    listTopicHeaders: jest.fn(async () => []),
    listSelfFacts: jest.fn(async () => []),
    putTopic: jest.fn(),
    getTopic: jest.fn(),
    getTopicBundle: jest.fn(),
    listTopicHeadersByCareDesc: jest.fn(),
    putSelfFact: jest.fn(),
    deleteSelfFact: jest.fn(),
    putWebFact: jest.fn(),
    listWebFacts: jest.fn(),
    ...over,
  }) as unknown as TopicRepository;

const req = (url = 'http://localhost/api/memory') => new Request(url, { method: 'GET' });

beforeEach(() => jest.clearAllMocks());

describe('GET /api/memory', () => {
  it('未認証は 401', async () => {
    mockGetSession.mockResolvedValueOnce(null);
    const res = await GET(req());
    expect(res.status).toBe(401);
  });

  it('Topic ヘッダを列挙し各 Topic の SELF fact を集約してソートして返す', async () => {
    mockGetSession.mockResolvedValue(session);
    const listTopicHeaders = jest.fn(async () => [
      makeTopic({ topicId: 't1', subject: '好きな食べ物' }),
      makeTopic({ topicId: 't2', subject: '仕事' }),
    ]);
    const listSelfFacts = jest.fn(async (_u: string, _c: string, topicId: string) => {
      if (topicId === 't1') return [makeFact({ topicId: 't1', factId: 'a', createdAt: 100 })];
      if (topicId === 't2') return [makeFact({ topicId: 't2', factId: 'b', createdAt: 200 })];
      return [];
    });
    mockGetTopicRepository.mockReturnValue(makeRepo({ listTopicHeaders, listSelfFacts }));

    const res = await GET(req());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.selfFacts).toHaveLength(2);
    // createdAt 降順 → b(200) が先頭
    expect(json.selfFacts[0].topicId).toBe('t2');
    expect(listSelfFacts).toHaveBeenCalledTimes(2);
    // id は decode 可能
    expect(decodeSelfFactId(json.selfFacts[0].id, 'u1')?.factId).toBe('b');
  });

  it('Topic が 0 件なら空配列', async () => {
    mockGetSession.mockResolvedValue(session);
    mockGetTopicRepository.mockReturnValue(makeRepo());
    const res = await GET(req());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.selfFacts).toEqual([]);
  });

  it('characterId クエリを指定するとそのキャラの Topic を取得する', async () => {
    mockGetSession.mockResolvedValue(session);
    const listTopicHeaders = jest.fn(async () => []);
    mockGetTopicRepository.mockReturnValue(makeRepo({ listTopicHeaders }));

    const res = await GET(req('http://localhost/api/memory?characterId=ageha'));
    expect(res.status).toBe(200);
    expect(listTopicHeaders).toHaveBeenCalledWith('u1', 'ageha');
  });

  it('不正な characterId は 400', async () => {
    mockGetSession.mockResolvedValue(session);
    mockGetTopicRepository.mockReturnValue(makeRepo());
    const res = await GET(req('http://localhost/api/memory?characterId=unknown'));
    expect(res.status).toBe(400);
  });

  it('管理者でない利用者が管理者だけのキャラを指定すると 400', async () => {
    mockGetSession.mockResolvedValue(session);
    mockGetTopicRepository.mockReturnValue(makeRepo());
    const res = await GET(req('http://localhost/api/memory?characterId=ageha-live'));
    expect(res.status).toBe(400);
  });

  it('管理者は管理者だけのキャラの記憶を取得できる', async () => {
    mockGetSession.mockResolvedValue({
      ...session,
      user: { ...session.user, roles: ['livetalk-admin'] },
    });
    const listTopicHeaders = jest.fn(async () => []);
    mockGetTopicRepository.mockReturnValue(makeRepo({ listTopicHeaders }));
    const res = await GET(req('http://localhost/api/memory?characterId=ageha-live'));
    expect(res.status).toBe(200);
    expect(listTopicHeaders).toHaveBeenCalledWith('u1', 'ageha-live');
  });

  it('DB エラーは 500', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGetSession.mockResolvedValue(session);
    mockGetTopicRepository.mockReturnValue(
      makeRepo({
        listTopicHeaders: jest.fn(async () => {
          throw new Error('db');
        }),
      })
    );
    const res = await GET(req());
    expect(res.status).toBe(500);
    spy.mockRestore();
  });
});
