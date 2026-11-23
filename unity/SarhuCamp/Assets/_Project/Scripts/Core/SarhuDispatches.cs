// ============================================================================
// 模块：SarhuDispatches（明史顾问审定的雪寒大战场分层战报与七兵种考据标注）
// 职责：提供 0s/18s/45s/78s/115s 场内外战报、7 类步骑兵种考据标注与胜负结算文案。
// 红线：严格区分【史实背景】【战报】【审美复原变体】【合理复原】【玩法改编】；
//       雪地冰河明标审美复原变体，不标「关宁铁骑」、不用红夷大炮、杜松不在留营、
//       吉林崖仅以战报呈现、局部撤离标明【玩法改编】且西路历史总败局不变。
// ============================================================================
namespace SarhuCamp.Core
{
    public struct OutcomeCopy
    {
        public string badge;
        public string title;
        public string body;
        public string historicalNote;
    }

    public struct UnitLoreLabel
    {
        public string name;
        public string shortName;
        public string role;
        public string evidenceTag;
        public string note;
    }

    /// <summary>
    /// 经明史顾问（game2）约束审定的 1619 萨尔浒雪寒山河大战场分层战报与 7 兵种考据标注（ADR-020）。
    /// </summary>
    public static class SarhuDispatches
    {
        public static readonly DispatchReport[] Timeline =
        {
            new DispatchReport
            {
                id = "disp-000-briefing",
                timeSec = 0f,
                tag = "史实背景",
                title = "【史实背景】西路分兵：山营据险守渡与【审美雪寒山河变体】",
                body = "1619年（万历四十七年）旧历三月初一，杜松主力已率众东趋界凡（吉林崖），不在本留营。本关地图展现崇山峻岭、雪原与半封冻冰河双渡口（属【审美复原变体/玩法改编】，不声称实测全雪或踏冰）；你指挥 9 支明军步骑保营阻渡，或沿西南雪谷保存局部有生力量。",
                urgent = false
            },
            new DispatchReport
            {
                id = "disp-018-fords-clash",
                timeSec = 18f,
                tag = "战报",
                title = "【战报】东岸重甲与游骑涉渡：守住北南双浅滩",
                body = "冰河东岸后金重甲先锋与弓步正压向北南两处石滩浅渡，敌游骑自冰河外缘高速包抄！深水主航道冰冷难越，请以刀牌兵掩护鸟铳于高坡齐射，长兵固守渡口迎击敌骑冲阵。",
                urgent = false
            },
            new DispatchReport
            {
                id = "disp-045-jilincliff-silent",
                timeSec = 45f,
                tag = "战报",
                title = "【战报】吉林崖方向绝音讯，后金二波精锐跨河压进",
                body = "东方界凡方向仅见远处山峦寒烟，联络斥候未返。本切片不另开吉林崖可玩战场；留营须趁我方辽东游骑机动优势反制敌方弓步与侧翼，稳住营阵。",
                urgent = true
            },
            new DispatchReport
            {
                id = "disp-082-north-pass-flank",
                timeSec = 82f,
                tag = "战报",
                title = "【战报】警讯！后金生力骑队自北山隘口南下袭背",
                body = "北麓崇山隘口侦得大批后金骑兵高速南扑，直指留营后翼与西南撤离峡谷口！切勿让鸟铳与溃乱队列暴露于敌骑侧背冲击之下。",
                urgent = true
            },
            new DispatchReport
            {
                id = "disp-115-withdraw-window",
                timeSec = 115f,
                tag = "玩法改编",
                title = "【玩法改编】大势承压：择机由西南雪谷撤离通路脱离",
                body = "山河各线战力消耗剧增。请留长兵或游骑断后阻截追兵，趁主力尚保秩序时下达「沿通路撤离」令经西南雪谷脱离。注：局部脱离属【玩法改编】，西路历史总败局不变。",
                urgent = true
            }
        };

        public static OutcomeCopy GetOutcomeCopy(BattleOutcome outcome)
        {
            if (outcome == BattleOutcome.EvacuatedPartial)
            {
                return new OutcomeCopy
                {
                    badge = "【玩法改编】局部脱离达成",
                    title = "山河局部编队已沿西南雪谷撤出",
                    body = "在冰河双渡与北隘口四面受压之际，你协同长兵、刀牌、鸟铳与辽东游骑稳住局部战线，成功掩护部分编队沿西南雪谷撤离通路脱离。",
                    historicalNote = "【审美变体与玩法边界】雪山冰河地貌属【审美复原变体】，保存局部兵力脱离属【玩法改编】。【史实】1619年三月初一明西路军在萨尔浒山与界凡分兵受挫，历史总败局不变。"
                };
            }

            return new OutcomeCopy
            {
                badge = "【玩法改编】留营局部失守",
                title = "雪岭阵线溃散，未能组织脱离",
                body = "受冰河渡口与北山包抄骑队夹击，留营局部秩序瓦解。建议开局用右键拖拽拉出「刀牌前屏 + 长兵拒骑 + 鸟铳高坡」横阵，并善用游骑驰援侧翼。",
                historicalNote = "【审美变体与历史边界】本关以匿名局部编队之协同与脱离为【玩法改编】验证目标；无论局部战果如何，1619年萨尔浒之战明西路军历史总败局不变。"
            };
        }

        public static UnitLoreLabel GetUnitLore(UnitType unitType)
        {
            switch (unitType)
            {
                case UnitType.MingSpearman:
                    return new UnitLoreLabel
                    {
                        name = "明军长兵（无盾拒骑）",
                        shortName = "明军长兵",
                        role = "2.8m 窄尖长枪方阵；保持编队时对正面冲击骑兵造成 2.2 倍反制重创。",
                        evidenceTag = "【合理复原】占位",
                        note = "维持无盾长枪轮廓以便快速识别反骑线；暗朱红为战术队色编码。"
                    };
                case UnitType.MingShieldGuard:
                    return new UnitLoreLabel
                    {
                        name = "明军刀牌步兵",
                        shortName = "明军刀牌",
                        role = "圆木藤牌 + 弯腰刀步战；高远程防矢遮蔽，专责顶在前线掩护火器与长兵。",
                        evidenceTag = "【合理复原】占位",
                        note = "按明史顾问复核补入：旧作长兵去盾乃为剪影分工，明步营本有盾牌近卫。"
                    };
                case UnitType.MingMatchlock:
                    return new UnitLoreLabel
                    {
                        name = "明军火器（火绳鸟铳）",
                        shortName = "明军火器",
                        role = "前装火绳鸟铳齐射穿甲、重挫重甲先锋与敌军士气，装填期需步兵掩护。",
                        evidenceTag = "【合理复原】占位",
                        note = "保守火绳机占位；不设红夷大炮，不编造史实全营口径或连发射速。"
                    };
                case UnitType.MingCavalry:
                    return new UnitLoreLabel
                    {
                        name = "明军辽东骑兵",
                        shortName = "明军游骑",
                        role = "普通无马铠战马配刀/短枪；高速机动、渡口驰援、侧背冲锋重击弓手与追兵。",
                        evidenceTag = "【合理复原】占位",
                        note = "S1 证西路有马兵渡河；不披重马铠、不贴「关宁铁骑」或御用鞍标签。"
                    };
                case UnitType.LaterJinHeavyMelee:
                    return new UnitLoreLabel
                    {
                        name = "后金重甲步战先锋",
                        shortName = "后金重步",
                        role = "厚重护甲配大刀长刃（S3 斐芬重甲步战线索）；扛矢强突营栅与盾阵。",
                        evidenceTag = "【合理复原】占位",
                        note = "据 S3 档案重甲步战记载做 1619 保守复原，绝不套乾隆仿古铠或晚清官服。"
                    };
                case UnitType.LaterJinCavalry:
                    return new UnitLoreLabel
                    {
                        name = "后金游骑甲兵",
                        shortName = "后金骑兵",
                        role = "无马铠战马高速绕翼，兼具游射与拔刀猛冲，最善猎杀暴露火器与撤离纵队。",
                        evidenceTag = "【合理复原】占位",
                        note = "毛缘护耳盔完全遮蔽发式、无清代辫发与白甲巴牙喇定装宣称；靛青队色。"
                    };
                default:
                    return new UnitLoreLabel
                    {
                        name = "后金弓箭兼近战甲兵",
                        shortName = "后金弓步",
                        role = "林缘与河岸先以弓矢齐射压低秩序、接敌后拔腰刀近战的双功能步兵。",
                        evidenceTag = "【合理复原】占位",
                        note = "毛缘遮发盔，无清中后期辫发官服；近战自动收弓拔刀。"
                    };
            }
        }
    }
}
