// ============================================================================
// 模块：SarhuContracts（共享数据契约与 360x360 雪寒山河世界常量）
// 职责：定义七类步骑兵种枚举、士气秩序四态、编队指令、骑兵冲锋与涉渡快照字段、
//       辽东崇山雪原/半封冻冰河/南北双渡口/扩建留营/西南峡谷撤离通路空间常量。
// 依据：ADR-020（M2-Grand）；雪寒冰河属【审美复原变体/玩法改编】，非现代水库，炮兵暂未入场。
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
    /// M2-Grand 萨尔浒大战场七类步骑占位兵种（ADR-020 审校约束内）
    /// </summary>
    public enum UnitType
    {
        MingSpearman,
        MingShieldGuard,
        MingMatchlock,
        MingCavalry,
        LaterJinArcher,
        LaterJinHeavyMelee,
        LaterJinCavalry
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

    public static class SarhuWorld
    {
        public const float Size = 360f;
        public const float Half = 180f;
        public const float WaterLevel = -3.8f;

        public static readonly Vector2 CampCenter = new Vector2(-58f, 12f);
        public const float CampRadius = 34f;

        public static readonly Vector2 OutpostCenter = new Vector2(-14f, -40f);
        public static readonly Vector2 EvacCenter = new Vector2(-142f, 132f);
        public const float EvacRadius = 18f;

        public const float NorthFordZ = -55f;
        public const float NorthFordHalfLen = 13.5f;
        public const float SouthFordZ = 52f;
        public const float SouthFordHalfLen = 14.5f;
        public static readonly Vector2 NorthPassCenter = new Vector2(-10f, -138f);

        public static readonly Vector2[] WithdrawalWaypoints =
        {
            new Vector2(-82f, 34f),
            new Vector2(-102f, 62f),
            new Vector2(-122f, 96f),
            new Vector2(-142f, 132f),
        };

        /// <summary>
        /// 扩建留营木栅弧段与三大营口缺口（不规整原木排布，无望楼）
        /// </summary>
        public static readonly PalisadeArc[] PalisadeArcs =
        {
            new PalisadeArc(-2.45f, -1.18f, 33.2f),
            new PalisadeArc(-0.72f, 0.34f, 34.0f),
            new PalisadeArc(0.78f, 1.82f, 33.0f),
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
        public float speedRatio; // 0..1+ 实测移速占基准速度比，用于驱动马蹄步频与扬雪强度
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
    }

    [Serializable]
    public struct DispatchReport
    {
        public string id;
        public float timeSec;
        public string tag; // "史实背景" | "战报" | "玩法改编"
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
        public int mingAlive;
        public int mingInitial;
        public int jinAlive;
        public int jinInitial;
        public int waveIndex;
        public readonly List<SquadSnapshot> squads = new List<SquadSnapshot>(24);
        public readonly List<SoldierSnapshot> soldiers = new List<SoldierSnapshot>(384);
        public readonly List<DispatchReport> reports = new List<DispatchReport>(12);
        public readonly List<BattleEvent> events = new List<BattleEvent>(128);
    }
}
