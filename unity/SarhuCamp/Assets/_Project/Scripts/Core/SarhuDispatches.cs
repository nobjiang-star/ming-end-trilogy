// ============================================================================
// 模块：SarhuDispatches（明史顾问审定的分层战报与结算文案）
// 职责：提供 0s/18s/42s/72s/105s 场内外战报、三类兵种考据标注与胜负结算文案。
// 红线：严格区分【史实背景】【战报】【合理复原】【玩法改编】；杜松不在留营，
//       吉林崖仅以战报呈现；局部兵力撤离标明【玩法改编】，西路历史总败局不变。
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
    /// 经明史顾问（game2）审定的 1619 萨尔浒山留营受攻分层战报、结算与兵种标注。
    /// 严守【史实背景】/【战报】/【合理复原】/【玩法改编】分层，杜松不在留营，吉林崖仅作战报呈现。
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
                title = "【史实背景】西路分兵：萨尔浒山留营与界凡相隔",
                body = "1619年（万历四十七年/天命四年）旧历三月初一。西路总兵杜松率主力渡河进迫界凡（吉林崖），萨尔浒山留营驻守高地与攻崖主力分兵相隔；杜松本人不在本营。你指挥留营匿名局部编队——稳阵并沿通路保存局部兵力属【玩法改编】，不改写历史总败局。",
                urgent = false
            },
            new DispatchReport
            {
                id = "disp-018-contact",
                timeSec = 18f,
                tag = "战报",
                title = "【战报】北东林缘接敌：后金步战先射后逼",
                body = "东北与正北疏落林缘出现后金步战甲兵，先以弓矢消耗木栅前沿秩序，继而借土石坡面逼近营界。请保持长兵正面并善用高坡火器齐射压制。",
                urgent = false
            },
            new DispatchReport
            {
                id = "disp-042-jilincliff-silent",
                timeSec = 42f,
                tag = "战报",
                title = "【战报】吉林崖方向失联：渡口斥候未返",
                body = "界凡—吉林崖方向仅见远空隐约烟尘，派往渡口联络的斥候迄今未归，与攻崖主力暂失音讯。本切片不另开第二战场，留营须立足当前高地独立应对。",
                urgent = false
            },
            new DispatchReport
            {
                id = "disp-072-jilincliff-worsening",
                timeSec = 72f,
                tag = "战报",
                title = "【战报】界凡战况恶化，留营营界承压加重",
                body = "远方传来界凡攻崖受阻之讯，西路两处分兵已难互援；同时后金后续步战力量持续压向萨尔浒山营口缺口。请密切关注各队秩序，择机收拢队形。",
                urgent = true
            },
            new DispatchReport
            {
                id = "disp-105-withdraw-window",
                timeSec = 105f,
                tag = "玩法改编",
                title = "【玩法改编】阵线难久持：把握西南通路撤离窗口",
                body = "留营正面与侧翼持续受压。请趁编队尚保秩序时下达「沿通路撤离」令，经西南山脊淡金通路保全有生力量。注：局部脱离属【玩法改编】，1619年明西路军历史总败局不变。",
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
                    title = "局部编队已沿预设通路撤出",
                    body = "在留营营界持续受压之际，你稳住了局部阵线秩序，将部分匿名编队沿西南山脊预设通路带离接战区，达成 M1 战术垂直切片验收目标。",
                    historicalNote = "【玩法改编说明】保存局部兵力并沿预设通路撤离属于关卡玩法改编，并非史料证实的英雄突围。【史实】1619年旧历三月初一，明西路军在萨尔浒山留营与界凡分兵受挫，西路军历史总败局不变。"
                };
            }

            return new OutcomeCopy
            {
                badge = "【玩法改编】留营局部失守",
                title = "留营阵线溃散，未能组织脱离",
                body = "受压编队秩序瓦解，未能在被冲散前沿西南预设通路撤出局部兵力。可重整部署，利用留营高地与火器齐射稳住阵脚，趁编队尚未溃散时尽早下达脱离令。",
                historicalNote = "【史实与玩法边界】本切片以匿名局部编队的秩序维持与脱离为【玩法改编】验证目标；无论局部能否撤出，1619年明西路军在萨尔浒之战中的历史总败局不变。"
            };
        }

        public static UnitLoreLabel GetUnitLore(UnitType unitType)
        {
            switch (unitType)
            {
                case UnitType.MingSpearman:
                    return new UnitLoreLabel
                    {
                        name = "明军长兵近战",
                        shortName = "明军长兵",
                        role = "无盾窄尖长枪阵列，稳住正面与掩护撤离通路。",
                        evidenceTag = "【合理复原】占位",
                        note = "首张切片收束为无盾长枪剪影以利阵线识别；暗朱红为战术队色编码。"
                    };
                case UnitType.MingMatchlock:
                    return new UnitLoreLabel
                    {
                        name = "明军火器（火绳鸟铳）",
                        shortName = "明军火器",
                        role = "少量前装火绳鸟铳齐射与白灰硝烟压制来敌，装填期脆弱。",
                        evidenceTag = "【合理复原】占位",
                        note = "保守火绳机占位，非燧发/近代步枪；不设红夷大炮，不编造史实口径与射速。"
                    };
                default:
                    return new UnitLoreLabel
                    {
                        name = "后金弓箭兼近战甲兵",
                        shortName = "后金弓步",
                        role = "先以弓矢消耗秩序、接敌后拔腰刀近战的双功能步战编队。",
                        evidenceTag = "【合理复原】占位",
                        note = "寒地盔帽遮发、无清中后期辫发官服与全员重甲；靛青为战术队色编码。"
                    };
            }
        }
    }
}
