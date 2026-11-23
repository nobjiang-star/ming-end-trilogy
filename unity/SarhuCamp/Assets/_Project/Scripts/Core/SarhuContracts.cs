// ============================================================================
// 模块：SarhuContracts（共享数据契约与世界常量）
// 职责：定义三类步兵枚举（明军长兵/明军火器/后金弓步）、士气秩序四态、编队指令、
//       留营与西南撤离通路空间常量，以及仿真与渲染解耦的只读快照与事件结构。
// 红线：仅含首张切片三类步兵占位；不含骑兵、炮兵或英雄技能。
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
    /// 首张切片严格限定三类步兵占位（ADR-009 / ADR-017 / ADR-018）
    /// </summary>
    public enum UnitType
    {
        MingSpearman,
        MingMatchlock,
        LaterJinArcher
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
        public const float Size = 140f;
        public const float Half = 70f;
        public static readonly Vector2 CampCenter = new Vector2(-16f, 14f);
        public const float CampRadius = 21f;
        public static readonly Vector2 EvacCenter = new Vector2(-55f, 51f);
        public const float EvacRadius = 11.5f;

        public static readonly Vector2[] WithdrawalWaypoints =
        {
            new Vector2(-24f, 22f),
            new Vector2(-34f, 32f),
            new Vector2(-45f, 42f),
            new Vector2(-55f, 51f),
        };

        /// <summary>
        /// 留营木栅弧段与缺口（不规整排布，无望楼）
        /// </summary>
        public static readonly PalisadeArc[] PalisadeArcs =
        {
            new PalisadeArc(-2.45f, -1.32f, 20.5f),
            new PalisadeArc(-0.92f, 0.25f, 21.2f),
            new PalisadeArc(0.65f, 1.72f, 20.2f),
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
    }

    [Serializable]
    public struct SquadSnapshot
    {
        public string id;
        public string name;
        public Faction faction;
        public UnitType unitType;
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
        public readonly List<SquadSnapshot> squads = new List<SquadSnapshot>(12);
        public readonly List<SoldierSnapshot> soldiers = new List<SoldierSnapshot>(128);
        public readonly List<DispatchReport> reports = new List<DispatchReport>(8);
        public readonly List<BattleEvent> events = new List<BattleEvent>(64);
    }
}
