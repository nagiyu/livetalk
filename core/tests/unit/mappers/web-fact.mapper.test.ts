import { InvalidEntityDataError, REMOVE_ATTRIBUTE } from '@nagiyu/aws';
import { WebFactMapper } from '../../../src/mappers/web-fact.mapper.js';
import type { WebFactEntity } from '../../../src/entities/web-fact.entity.js';

const TIMESTAMP = 1_700_000_000_000;
const KEY = { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-001', factId: 'F1' };

function buildEntity(overrides: Partial<WebFactEntity> = {}): WebFactEntity {
  return {
    userId: 'u1',
    characterId: 'hiyori',
    topicId: 'TOPIC-001',
    factId: 'F1',
    text: '新作コーヒーが発売された',
    sourceUrls: ['https://example.com'],
    volatility: 'high',
    observedAt: TIMESTAMP,
    createdAt: TIMESTAMP,
    ...overrides,
  };
}

function buildItem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    PK: 'USER#u1',
    SK: 'CHAR#hiyori#TOPIC#TOPIC-001#WEB#F1',
    Type: 'WebFact',
    UserID: 'u1',
    CharacterID: 'hiyori',
    TopicID: 'TOPIC-001',
    FactID: 'F1',
    Text: '新作コーヒーが発売された',
    SourceUrls: ['https://example.com'],
    Volatility: 'high',
    ObservedAt: TIMESTAMP,
    CreatedAt: TIMESTAMP,
    ...overrides,
  };
}

describe('WebFactMapper', () => {
  const mapper = new WebFactMapper();

  it('entityType は WebFact になる', () => {
    expect(mapper.entityType).toBe('WebFact');
  });

  it('buildKeys は PK=USER#<userId> / SK=CHAR#<charId>#TOPIC#<topicId>#WEB#<factId> を返す', () => {
    const keys = mapper.buildKeys(KEY);

    expect(keys).toEqual({ PK: 'USER#u1', SK: 'CHAR#hiyori#TOPIC#TOPIC-001#WEB#F1' });
    expect(Object.keys(keys)).toEqual(['PK', 'SK']);
  });

  it('getKey は Entity からビジネスキーを取り出す', () => {
    expect(mapper.getKey(buildEntity())).toEqual(KEY);
  });

  describe('toItem', () => {
    it('nextReview がなければ NextReview を付けない', () => {
      const item = mapper.toItem(buildEntity({ volatility: 'stable' }));

      expect(item).toEqual(buildItem({ Volatility: 'stable' }));
      expect(item).not.toHaveProperty('NextReview');
      expect(item).not.toHaveProperty('UpdatedAt');
    });

    it('nextReview があれば NextReview だけを付け、GSI4 の属性は付けない', () => {
      const item = mapper.toItem(buildEntity({ nextReview: TIMESTAMP + 5 }));

      expect(item).toEqual(buildItem({ NextReview: TIMESTAMP + 5 }));
      expect(item).not.toHaveProperty('GSI4PK');
      expect(item).not.toHaveProperty('GSI4SK');
    });
  });

  describe('重要通知の判定結果', () => {
    it('判定結果がなければ属性を付けない', () => {
      const item = mapper.toItem(buildEntity());
      expect(item).not.toHaveProperty('EscalationJudgedOn');
      expect(item).not.toHaveProperty('EscalationEventDate');
    });

    it('判定結果があれば判定した日と予定の日付を保存する', () => {
      const item = mapper.toItem(
        buildEntity({ escalationJudgedOn: '2026-06-07', escalationEventDate: '2026-06-12' })
      );
      expect(item).toEqual(
        buildItem({ EscalationJudgedOn: '2026-06-07', EscalationEventDate: '2026-06-12' })
      );
    });

    it('日付なし (null) の判定は空文字で保存し、null として読み戻す', () => {
      const item = mapper.toItem(
        buildEntity({ escalationJudgedOn: '2026-06-07', escalationEventDate: null })
      );
      expect(item).toEqual(
        buildItem({ EscalationJudgedOn: '2026-06-07', EscalationEventDate: '' })
      );
      expect(mapper.toEntity(item)).toEqual(
        buildEntity({ escalationJudgedOn: '2026-06-07', escalationEventDate: null })
      );
    });

    it('旧データ (判定結果なし) は両方 undefined で読む', () => {
      const entity = mapper.toEntity(buildItem());
      expect(entity.escalationJudgedOn).toBeUndefined();
      expect(entity.escalationEventDate).toBeUndefined();
    });

    it('判定した日だけある item は日付なしとして読む', () => {
      expect(mapper.toEntity(buildItem({ EscalationJudgedOn: '2026-06-07' }))).toEqual(
        buildEntity({ escalationJudgedOn: '2026-06-07', escalationEventDate: null })
      );
    });

    it('更新では日付なし (null) を削除にせず空文字にする', () => {
      expect(
        mapper.toUpdateAttributes({ escalationJudgedOn: '2026-06-07', escalationEventDate: null })
      ).toEqual({ EscalationJudgedOn: '2026-06-07', EscalationEventDate: '' });
    });

    it('更新では予定の日付をそのまま書き、指定しなければ触らない', () => {
      expect(mapper.toUpdateAttributes({ escalationEventDate: '2026-06-12' })).toEqual({
        EscalationEventDate: '2026-06-12',
      });
      const attributes = mapper.toUpdateAttributes({ text: '更新' });
      expect(attributes.EscalationJudgedOn).toBeUndefined();
      expect(attributes.EscalationEventDate).toBeUndefined();
    });
  });

  describe('toUpdateAttributes', () => {
    it('nextReview を変えるときは NextReview だけを更新する', () => {
      expect(mapper.toUpdateAttributes({ nextReview: TIMESTAMP + 9 })).toEqual({
        NextReview: TIMESTAMP + 9,
      });
    });

    it('nextReview を null にすると NextReview を削除する', () => {
      expect(mapper.toUpdateAttributes({ nextReview: null })).toEqual({
        NextReview: REMOVE_ATTRIBUTE,
      });
    });

    it('nextReview を変えないときは NextReview に触れない', () => {
      const attributes = mapper.toUpdateAttributes({ text: '更新' });

      expect(attributes.Text).toBe('更新');
      expect(attributes.NextReview).toBeUndefined();
      expect(attributes).not.toHaveProperty('GSI4PK');
      expect(attributes).not.toHaveProperty('GSI4SK');
    });

    it.each(['text', 'sourceUrls', 'volatility', 'observedAt'] as const)(
      '必須項目 %s を null にすると InvalidEntityDataError をスローする',
      (field) => {
        expect(() => mapper.toUpdateAttributes({ [field]: null })).toThrow(InvalidEntityDataError);
      }
    );

    it.each([
      ['userId', { userId: 'u1' }],
      ['characterId', { characterId: 'hiyori' }],
      ['topicId', { topicId: 'TOPIC-001' }],
      ['factId', { factId: 'F1' }],
      ['createdAt', { createdAt: TIMESTAMP }],
    ] as const)(
      '変更不可の項目 %s を含めると、値が同じでも InvalidEntityDataError をスローする',
      (_field, changes) => {
        expect(() => mapper.toUpdateAttributes(changes)).toThrow(InvalidEntityDataError);
      }
    );
  });

  describe('toEntity', () => {
    it('Item を camelCase の Entity に変換する', () => {
      expect(mapper.toEntity(buildItem({ NextReview: 5 }))).toEqual(buildEntity({ nextReview: 5 }));
    });

    it('NextReview がなければ nextReview を持たない', () => {
      expect(mapper.toEntity(buildItem())).not.toHaveProperty('nextReview');
    });

    it('既存 item に残る GSI4PK / GSI4SK は読み出しに影響しない', () => {
      const legacy = buildItem({ NextReview: 7, GSI4PK: 'hiyori#STALE#u1', GSI4SK: 7 });

      expect(mapper.toEntity(legacy)).toEqual(buildEntity({ nextReview: 7 }));
      expect(mapper.toEntity({ ...buildItem(), GSI4PK: 'hiyori#STALE#u1', GSI4SK: 7 })).toEqual(
        buildEntity()
      );
    });

    it('SourceUrls が無ければ空配列にする', () => {
      expect(mapper.toEntity(buildItem({ SourceUrls: undefined })).sourceUrls).toEqual([]);
    });

    it('SourceUrls が空のリストなら空配列として読む', () => {
      expect(mapper.toEntity(buildItem({ SourceUrls: [] })).sourceUrls).toEqual([]);
    });

    it.each([
      ['文字列', 'https://example.com'],
      ['null', null],
      ['文字列以外の要素を含むリスト', ['https://example.com', 1]],
    ])('SourceUrls が%sのときは InvalidEntityDataError をスローする', (_label, value) => {
      expect(() => mapper.toEntity(buildItem({ SourceUrls: value }))).toThrow(
        InvalidEntityDataError
      );
    });

    it('旧形式の createdAt (ISO 文字列・エポック秒) をミリ秒で読む', () => {
      expect(
        mapper.toEntity(buildItem({ CreatedAt: new Date(TIMESTAMP).toISOString() })).createdAt
      ).toBe(TIMESTAMP);
      expect(mapper.toEntity(buildItem({ CreatedAt: TIMESTAMP / 1000 })).createdAt).toBe(TIMESTAMP);
    });

    it('Volatility が不正な場合は InvalidEntityDataError をスローする', () => {
      expect(() => mapper.toEntity(buildItem({ Volatility: 'unknown' }))).toThrow(
        InvalidEntityDataError
      );
    });

    it.each([
      'UserID',
      'CharacterID',
      'TopicID',
      'FactID',
      'Text',
      'Volatility',
      'ObservedAt',
      'CreatedAt',
    ])('必須フィールド %s が欠けている場合は InvalidEntityDataError をスローする', (field) => {
      const item = buildItem();
      delete item[field];

      expect(() => mapper.toEntity(item)).toThrow(InvalidEntityDataError);
    });
  });

  it('Entity -> Item -> Entity の変換で元に戻る', () => {
    const original = buildEntity({ nextReview: TIMESTAMP + 5 });

    expect(mapper.toEntity(mapper.toItem(original))).toEqual(original);
  });
});
