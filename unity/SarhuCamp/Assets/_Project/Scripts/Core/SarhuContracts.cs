// ============================================================================
// 模块：SarhuContracts（共享数据契约与 360x360 浑河-苏子河-萨尔浒山-界藩山吉林崖真实地理常量）
// 职责：定义辽东边军（步营/车营/骑营）与后金八旗（含巴牙喇重甲护军）七类兵种枚举、
//       五阶段战役状态（强渡半渡受袭 -> 吉林崖受阻 -> 狂风黄沙与明兵举火 -> 四面合围死战到底）、
//       浑河-苏子河 T 形两河交汇、南岸萨尔浒山大营、河西滞留重车营、北岸界藩山吉林崖空间常量。
// 依据：ADR-021 & docs/history/sarhu-west-route-dusong-source-v1.md（邮箱史料考据）。
// ============================================================================
using System;
using System.Collections.Generic;
using UnityEngine;

namespace SarhuCamp.Core
{
    public enum Faction
    {
        Ming,
        LaterJin
    }

    /// <summary>
    /// 萨尔浒之战（西路杜松军）七类实战兵种（ADR-021 邮箱史料考据：明军车/步/骑三营 vs 后金八旗骑射与巴牙喇重甲护军）
    /// </summary>
    public enum UnitType
    {
        MingSpearman,       // 明军步营 · 长枪手（无盾长枪拒骑方阵）
        MingShieldGuard,    // 明军步营 · 刀盾手（藤木圆牌 + 腰刀护卫）
        MingMatchlock,      // 明军步营/车营 · 火绳鸟铳手（受狂风黄沙影响装填与命中）
        MingCavalry,        // 明军骑营 · 辽东/宣大/延绥边镇战骑（王宣、赵梦麟部，无马铠）
        LaterJinArcher,     // 后金八旗 · 骑步混合弓箭甲兵（先射后拔刀，入夜对举火明军有暗射加成）
        LaterJinHeavyMelee, // 后金八旗 · 巴牙喇双层重甲护军（铁片札甲/牛皮甲/暗甲，下马步战强攻破阵）
        LaterJinCavalry     // 后金八旗 · 精锐旗骑（上马骑射、冲锋破阵、追击截杀）
    }

    /// <summary>兵种属性辅助判定</summary>
    public static class SarhuUnitRules
    {
        public static bool IsCavalry(UnitType unitType)
        {
            return unitType == UnitType.MingCavalry || unitType == UnitType.LaterJinCavalry;
        }

        public static bool IsMing(UnitType unitType)
        {
            return unitType == UnitType.MingSpearman ||
                   unitType == UnitType.MingShieldGuard ||
                   unitType == UnitType.MingMatchlock ||
                   unitType == UnitType.MingCavalry;
        }
    }

    public enum OrderState
    {
        Steady,
        Shaken,
        Wavering,
        Routed
    }

    public enum SquadCommand
    {
        HoldFormation,
        Move,
        Stop,
        Withdraw
    }

    public enum SoldierAnimState
    {
        Idle,
        March,
        Brace,
        Melee,
        Aim,
        Fire,
        Reload,
        Charge,
        Rout,
        Dead
    }

    public enum BattleOutcome
    {
        Ongoing,
        EvacuatedPartial,
        Overrun
    }

    public enum BattleEventType
    {
        MatchlockVolley,
        ArrowVolley,
        MeleeClash,
        CavalryCharge,
        SoldierDown,
        OrderChanged,
        CommandIssued,
        SquadEvacuated,
        ReportAdded
    }

    [Serializable]
    public struct PalisadeArc
    {
        public float startAngle;
        public float endAngle;
        public float radius;

        public PalisadeArc(float startAngle, float endAngle, float radius)
        {
            this.startAngle = startAngle;
            this.endAngle = endAngle;
            this.radius = radius;
        }
    }

    /// <summary>
    /// 1619年三月初一（公历4月14日）西路杜松军战场三大核心真实地理板块空间常量：
    /// 1. 浑河与支流苏子河交汇带（初春冰消雪融、春潮暴涨、夹杂浮冰、水流湍急无桥）；
    /// 2. 浑河南岸 · 萨尔浒山高地大营（驻留营步营与少量车营）+ 河西岸滞留重型车营火炮；
    /// 3. 苏子河北/东岸 · 界藩山吉林崖险要高地（后金筑城要塞）与崖下杜松千人先锋列阵台地。
    /// 坐标系约定：-X 为西（抚顺关来向），+X 为东（界藩/赫图阿拉方向），-Z 为北（界藩吉林崖方向），+Z 为南（萨尔浒山方向）。
    /// </summary>
    public static class SarhuWorld
    {
        public const float Size = 360f;
        public const float Half = 180f;
        public const float WaterLevel = -3.8f;

        // 1. 浑河南岸 · 萨尔浒山大营高地（位于浑河西流主干以南、苏子河以西）
        public static readonly Vector2 CampCenter = new Vector2(-68f, 92f);
        public const float CampRadius = 30f;

        // 2. 河西岸 · 滞留未渡的重型车营与火炮辎重阵地（《三朝辽事实录》弃重车辎重于河后）
        public static readonly Vector2 StrandedWagonsCenter = new Vector2(-58f, -48f);

        // 3. 苏子河北/东岸 · 杜松千人先锋已渡河列阵台地中心 & 前锋军旗点
        public static readonly Vector2 VanguardCenter = new Vector2(48f, -14f);
        public static readonly Vector2 OutpostCenter = new Vector2(36f, -22f);

        // 4. 苏子河东北岸 · 界藩山吉林崖高地要塞（后金筑城夫役与两旗精锐据守高崖）
        public static readonly Vector2 JilinCliffCenter = new Vector2(132f, -64f);
        public const float JilinCliffRadius = 38f;

        // 5. 浑河-苏子河两处春潮涉渡浅滩（北渡口：先锋已渡、第一批半渡主力受袭处；南渡口：苏子河口第二批半渡主力受袭处）
        public const float NorthFordZ = -52f;
        public const float NorthFordHalfLen = 14.5f;
        public const float SouthFordZ = 54f;
        public const float SouthFordHalfLen = 14.5f;

        // 6. 浑河西流主干道中心 Z（自两河交汇口 x≈-8, z≈16 向西流往抚顺方向 x=-180, z=28，分隔河西北岸与南岸萨尔浒山）
        public const float HunWestRiverZ = 22f;

        // 7. 终局被逼退堕河点与北山口合围通道
        public static readonly Vector2 NorthPassCenter = new Vector2(18f, -142f);
        public static readonly Vector2 EvacCenter = new Vector2(-142f, 132f);
        public const float EvacRadius = 18f;

        public static readonly Vector2[] WithdrawalWaypoints =
        {
            new Vector2(28f, -24f),
            new Vector2(8f, -46f),
            new Vector2(-12f, -52f),
            new Vector2(-42f, -52f),
        };

        /// <summary>
        /// 浑河南岸萨尔浒山大营木栅与车营弧段
        /// </summary>
        public static readonly PalisadeArc[] PalisadeArcs =
        {
            new PalisadeArc(-2.45f, -1.18f, 29.2f),
            new PalisadeArc(-0.72f, 0.34f, 30.0f),
            new PalisadeArc(0.78f, 1.82f, 29.0f),
        };
    }

    [Serializable]
    public struct SoldierSnapshot
    {
        public string id;
        public string squadId;
        public Faction faction;
        public UnitType unitType;
        public Vector3 position;
        public float facing; // radians, atan2(dx, dz)
        public bool alive;
        public float hpRatio;
        public SoldierAnimState anim;
        public float animTime;
        public bool inMelee;
        public float slope;
        public bool inForest;
        public bool inFord;
        public float speedRatio;
    }

    [Serializable]
    public struct SquadSnapshot
    {
        public string id;
        public string name;
        public Faction faction;
        public UnitType unitType;
        public bool isCavalry;
        public SquadCommand command;
        public OrderState orderState;
        public float morale;
        public float cohesion;
        public int aliveCount;
        public int initialCount;
        public Vector3 center;
        public Vector2 target;
        public float facing;
        public bool selected;
        public bool evacuated;
        public bool inCamp;
        public bool inForest;
        public bool inFord;
        public bool onWithdrawalPath;
        public float volleyReady; // 0..1
        public bool isVanguardPlayer; // true = 玩家可指挥的北岸千人先锋编队；false = 河中半渡主力或南岸萨尔浒山友军
    }

    [Serializable]
    public struct DispatchReport
    {
        public string id;
        public float timeSec;
        public string tag; // "阶段一/二" | "阶段三" | "阶段四" | "阶段五" | "史实考据"
        public string title;
        public string body;
        public bool urgent;
    }

    [Serializable]
    public struct BattleEvent
    {
        public BattleEventType type;
        public Vector3 position;
        public Vector3 targetPosition;
        public bool hasTarget;
        public Faction faction;
        public SquadCommand command;
        public OrderState orderState;
        public int count;
        public string squadId;
    }

    public class SimulationSnapshot
    {
        public float timeSec;
        public bool paused;
        public BattleOutcome outcome;
        public int evacuatedSoldiers;
        public int evacuatedSquads;
        public int mingAlive;          // 玩家可指挥千人先锋当前存活人数
        public int mingInitial;        // 玩家可指挥千人先锋初始人数（1,000）
        public int halfCrossingAlive;  // 河中半渡主力 + 南岸萨尔浒山留营当前存活人数（初始 240）
        public int halfCrossingInitial;
        public int jinAlive;
        public int jinInitial;
        public int jinKills;           // 玩家先锋累计歼敌数
        public int waveIndex;
        public int battleStage = 2;    // 2=强渡浑河半渡受袭, 3=吉林崖受阻与六旗扑萨尔浒, 4=狂风黄沙与入夜举火, 5=六旗合围杜松阵亡
        public float windSandIntensity; // 0..1 阶段四午后狂风起沙强度
        public float nightTorchIntensity; // 0..1 阶段四/五入夜与明兵举火/南岸大火强度
        public readonly List<SquadSnapshot> squads = new List<SquadSnapshot>(32);
        public readonly List<SoldierSnapshot> soldiers = new List<SoldierSnapshot>(2560);
        public readonly List<DispatchReport> reports = new List<DispatchReport>(12);
        public readonly List<BattleEvent> events = new List<BattleEvent>(128);
    }
}
