// ============================================================================
// 模块：SarhuHudController（M2-Grand 360x360 雪寒山河 · 9 队原创刻本与 200x200 舆图 HUD）
// 职责：ScreenSpaceCamera Canvas（planeDistance=0.85）、OS 动态中文字体栈（零方块）、
//       非 HDR 宣纸刻本色板、顶部冰河渡口快跳与兵力波次栏、左侧 9 队紧凑编队卡、
//       左下 7 兵种详情卡（多选拉横阵提示）、底部命令条、右上战报卷轴与 200x200 雪山冰河小地图。
// ============================================================================
using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.UI;
using UnityEngine.UI;
using SarhuCamp.Core;

namespace SarhuCamp.UI
{
    public struct HudCallbacks
    {
        public Action<SquadCommand> onCommand;
        public Action<string, bool> onSelectSquad;
        public Action<float, float> onMinimapNavigate;
        public Action onTogglePause;
        public Action onReset;
        public Action onToggleMute;
        public Action onToggleInspectMode;
        public Action onFocusCamp;
        public Action onFocusFords;
        public Action onFocusWithdraw;
    }

    /// <summary>
    /// 1619 萨尔浒雪寒山河大战场 —— 原创明代刻本 / 舆图风 uGUI HUD 控制器（ADR-020）。
    /// 严格采用 ScreenSpaceCamera Canvas、OS 动态中文字体（零方块）、InputSystemUIInputModule 与 SDR 宣纸色板。
    /// </summary>
    public class SarhuHudController : MonoBehaviour
    {
        // =====================================================================
        // 美术圣经 v0 色板（全部 RGB <= 0.94，严防触发 HDR Bloom）
        // =====================================================================
        private static readonly Color ColPaper = new Color(0.937f, 0.906f, 0.839f, 0.92f);        // #EFE7D6 宣纸米白
        private static readonly Color ColPaperSolid = new Color(0.937f, 0.906f, 0.839f, 0.98f);
        private static readonly Color ColPaperDim = new Color(0.875f, 0.824f, 0.725f, 0.94f);     // 宣纸暗底
        private static readonly Color ColPaperCard = new Color(0.918f, 0.882f, 0.808f, 0.92f);
        private static readonly Color ColInk = new Color(0.118f, 0.106f, 0.094f, 1.0f);           // #1E1B18 墨黑
        private static readonly Color ColInkMuted = new Color(0.325f, 0.286f, 0.243f, 1.0f);      // 淡墨
        private static readonly Color ColMingRed = new Color(0.616f, 0.169f, 0.133f, 1.0f);       // #9D2B22 暗朱红
        private static readonly Color ColJinIndigo = new Color(0.157f, 0.275f, 0.400f, 1.0f);     // #284666 靛青
        private static readonly Color ColBronze = new Color(0.549f, 0.420f, 0.247f, 1.0f);        // #8C6B3F 旧铜边
        private static readonly Color ColPaleGold = new Color(0.851f, 0.655f, 0.290f, 1.0f);      // #D9A74A 淡金
        private static readonly Color ColSteady = new Color(0.227f, 0.412f, 0.267f, 1.0f);        // 松绿·稳
        private static readonly Color ColShaken = new Color(0.718f, 0.510f, 0.157f, 1.0f);        // 枯黄·摇
        private static readonly Color ColWavering = new Color(0.722f, 0.306f, 0.141f, 1.0f);      // 焦赭·危
        private static readonly Color ColRouted = new Color(0.455f, 0.322f, 0.435f, 1.0f);        // 紫灰·溃
        private static readonly Color ColEvac = new Color(0.263f, 0.431f, 0.416f, 1.0f);          // 青灰·撤
        private static readonly Color ColTrackBg = new Color(0.765f, 0.710f, 0.616f, 0.95f);

        private const int MinimapRes = 200;
        private const int MaxMingCards = 9;

        private UnityEngine.Camera uiCamera;
        private HudCallbacks callbacks;
        private bool initialized;

        private Canvas canvas;
        private RectTransform canvasRect;
        private Font zhFont;

        // 程序化刻本切片贴图与 Sprite
        private Texture2D panelTex;
        private Sprite panelSprite;
        private Texture2D sealTex;
        private Sprite sealSprite;
        private Texture2D dragTex;
        private Sprite dragSprite;

        // 顶部栏引用
        private Text topStatsText;
        private Button inspectBtn;
        private Text inspectBtnText;
        private Text muteBtnText;
        private Text pauseBtnText;

        // 左侧 9 支明军编队紧凑快捷卡
        private readonly List<SquadCardWidgets> squadCards = new List<SquadCardWidgets>(MaxMingCards);

        // 左下选中编队详情卡
        private GameObject detailPanel;
        private Text detailTitleText;
        private Text detailCountText;
        private Text detailLayerText;
        private Text detailRoleText;
        private Text detailOrderLabelText;
        private readonly Image[] detailOrderSegs = new Image[3];
        private Text detailCmdTerrainText;
        private GameObject reloadBarRoot;
        private Image reloadBarFill;
        private Text reloadBarLabel;

        // 底部中栏 4 联命令按钮
        private readonly Dictionary<SquadCommand, Image> cmdButtonBgs = new Dictionary<SquadCommand, Image>(4);

        // 右上宣纸卷轴战报槽
        private RectTransform dispatchPanelRect;
        private GameObject dispatchScrollRoot;
        private RectTransform dispatchContentRect;
        private Text dispatchToggleText;
        private bool dispatchCollapsed;
        private int lastReportCount = -1;

        // 右下 200x200 动态雪寒山河舆图
        private RawImage minimapRaw;
        private Texture2D minimapTex;
        private Color32[] minimapBasePixels;
        private Color32[] minimapWorkPixels;
        private float lastMinimapRefreshTime = -10f;

        // 拖拽框选矩形
        private RectTransform dragBoxRectTransform;
        private GameObject dragBoxGo;

        // 结算刻本遮罩
        private GameObject outcomeOverlay;
        private Text outcomeBadgeText;
        private Text outcomeTitleText;
        private Text outcomeBodyText;
        private Text outcomeStatsText;
        private Text outcomeHistoryText;
        private BattleOutcome lastShownOutcome = BattleOutcome.Ongoing;

        private sealed class SquadCardWidgets
        {
            public string squadId;
            public GameObject root;
            public Image bgImage;
            public Image accentBar;
            public Image typeBadgeBg;
            public Text typeBadgeText;
            public Text nameText;
            public Text countText;
            public Image orderBadgeBg;
            public Text orderBadgeText;
        }

        private sealed class MinimapPointerCatcher : MonoBehaviour, IPointerDownHandler, IDragHandler
        {
            public RectTransform targetRect;
            public UnityEngine.Camera uiCam;
            public Action<float, float> onNavigate;

            public void OnPointerDown(PointerEventData eventData)
            {
                if (eventData.button == PointerEventData.InputButton.Left)
                    DispatchPointer(eventData);
            }

            public void OnDrag(PointerEventData eventData)
            {
                if (eventData.button == PointerEventData.InputButton.Left)
                    DispatchPointer(eventData);
            }

            private void DispatchPointer(PointerEventData eventData)
            {
                if (targetRect == null || onNavigate == null) return;
                if (!RectTransformUtility.ScreenPointToLocalPointInRectangle(targetRect, eventData.position, uiCam, out Vector2 local))
                    return;

                Rect r = targetRect.rect;
                float u = Mathf.Clamp01((local.x - r.xMin) / Mathf.Max(1f, r.width));
                float v = Mathf.Clamp01((local.y - r.yMin) / Mathf.Max(1f, r.height));

                float worldX = Mathf.Lerp(-SarhuWorld.Half, SarhuWorld.Half, u);
                float worldZ = Mathf.Lerp(SarhuWorld.Half, -SarhuWorld.Half, v);
                onNavigate.Invoke(worldX, worldZ);
            }
        }

        public void Initialize(UnityEngine.Camera uiCamera, HudCallbacks callbacks)
        {
            this.uiCamera = uiCamera;
            this.callbacks = callbacks;
            if (initialized) return;
            initialized = true;

            EnsureEventSystem();
            LoadChineseFont();
            BuildProceduralSprites();
            BuildCanvasRoot();
            BuildTopBar();
            BuildSquadQuickList();
            BuildSelectedSquadDetailCard();
            BuildBottomCommandBar();
            BuildDispatchScrollPanel();
            BuildMinimapPanel();
            BuildDragSelectionBox();
            BuildOutcomeModal();
        }

        private void OnDestroy()
        {
            if (panelSprite != null) Destroy(panelSprite);
            if (panelTex != null) Destroy(panelTex);
            if (sealSprite != null) Destroy(sealSprite);
            if (sealTex != null) Destroy(sealTex);
            if (dragSprite != null) Destroy(dragSprite);
            if (dragTex != null) Destroy(dragTex);
            if (minimapTex != null) Destroy(minimapTex);
        }

        private float _hudRefreshAccumulator = 99f;

        public void UpdateHud(
            SimulationSnapshot state,
            Vector3 camTarget,
            float camDist,
            bool inspectMode,
            bool muted,
            Rect? dragBoxRect)
        {
            if (!initialized || state == null) return;

            UpdateDragSelectionBox(dragBoxRect);

            _hudRefreshAccumulator += Time.unscaledDeltaTime;
            if (_hudRefreshAccumulator < 0.10f) return;
            _hudRefreshAccumulator = 0f;

            UpdateTopBar(state, inspectMode, muted);
            UpdateSquadQuickList(state);
            UpdateSelectedDetailAndCommands(state);
            UpdateDispatches(state);
            UpdateMinimap(state, camTarget, camDist);
            UpdateOutcomeModal(state);
        }

        // =====================================================================
        // 初始化：EventSystem、OS 动态中文字体与刻本切片贴图
        // =====================================================================

        private void EnsureEventSystem()
        {
            EventSystem es = FindAnyObjectByType<EventSystem>();
            if (es == null)
            {
                var esGo = new GameObject("EventSystem");
                es = esGo.AddComponent<EventSystem>();
                esGo.AddComponent<InputSystemUIInputModule>();
            }
            else if (es.GetComponent<InputSystemUIInputModule>() == null)
            {
                var legacy = es.GetComponent<StandaloneInputModule>();
                if (legacy != null) Destroy(legacy);
                es.gameObject.AddComponent<InputSystemUIInputModule>();
            }
        }

        private void LoadChineseFont()
        {
            zhFont = Font.CreateDynamicFontFromOSFont(
                new[]
                {
                    "Songti SC",
                    "STSong",
                    "PingFang SC",
                    "Hiragino Sans GB",
                    "Microsoft YaHei",
                    "SimSun",
                    "Arial Unicode MS"
                },
                22
            );

            if (zhFont == null)
            {
                zhFont = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            }
        }

        private void BuildProceduralSprites()
        {
            const int s = 64;
            panelTex = new Texture2D(s, s, TextureFormat.RGBA32, false)
            {
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp
            };
            Color32[] px = new Color32[s * s];
            Color32 fill = new Color32(255, 255, 255, 255);
            Color32 bronze = new Color32(140, 107, 63, 255);
            Color32 inkLine = new Color32(62, 52, 42, 220);

            for (int y = 0; y < s; y++)
            {
                for (int x = 0; x < s; x++)
                {
                    bool outer = x < 2 || x >= s - 2 || y < 2 || y >= s - 2;
                    bool inner = (x == 4 || x == s - 5) && y >= 4 && y <= s - 5
                              || (y == 4 || y == s - 5) && x >= 4 && x <= s - 5;
                    bool cornerBracket =
                        ((x < 10 && y < 3) || (x < 3 && y < 10)) ||
                        ((x >= s - 10 && y < 3) || (x >= s - 3 && y < 10)) ||
                        ((x < 10 && y >= s - 3) || (x < 3 && y >= s - 10)) ||
                        ((x >= s - 10 && y >= s - 3) || (x >= s - 3 && y >= s - 10));

                    if (cornerBracket || outer) px[y * s + x] = bronze;
                    else if (inner) px[y * s + x] = inkLine;
                    else px[y * s + x] = fill;
                }
            }
            panelTex.SetPixels32(px);
            panelTex.Apply(false, false);
            panelSprite = Sprite.Create(panelTex, new Rect(0, 0, s, s), new Vector2(0.5f, 0.5f), 100f, 0, SpriteMeshType.FullRect, new Vector4(10, 10, 10, 10));

            const int ss = 32;
            sealTex = new Texture2D(ss, ss, TextureFormat.RGBA32, false) { filterMode = FilterMode.Point };
            Color32[] spx = new Color32[ss * ss];
            for (int y = 0; y < ss; y++)
            {
                for (int x = 0; x < ss; x++)
                {
                    bool border = x == 0 || x == ss - 1 || y == 0 || y == ss - 1;
                    bool cornerCut = (x == 0 || x == ss - 1) && (y == 0 || y == ss - 1);
                    if (cornerCut) spx[y * ss + x] = new Color32(0, 0, 0, 0);
                    else if (border) spx[y * ss + x] = new Color32(255, 255, 255, 255);
                    else spx[y * ss + x] = new Color32(255, 255, 255, 238);
                }
            }
            sealTex.SetPixels32(spx);
            sealTex.Apply(false, false);
            sealSprite = Sprite.Create(sealTex, new Rect(0, 0, ss, ss), new Vector2(0.5f, 0.5f), 100f, 0, SpriteMeshType.FullRect, new Vector4(4, 4, 4, 4));

            dragTex = new Texture2D(ss, ss, TextureFormat.RGBA32, false) { filterMode = FilterMode.Point };
            Color32[] dpx = new Color32[ss * ss];
            Color32 dFill = new Color32(217, 167, 74, 42);
            Color32 dEdge = new Color32(236, 192, 102, 245);
            for (int y = 0; y < ss; y++)
            {
                for (int x = 0; x < ss; x++)
                {
                    bool edge = x < 2 || x >= ss - 2 || y < 2 || y >= ss - 2;
                    dpx[y * ss + x] = edge ? dEdge : dFill;
                }
            }
            dragTex.SetPixels32(dpx);
            dragTex.Apply(false, false);
            dragSprite = Sprite.Create(dragTex, new Rect(0, 0, ss, ss), new Vector2(0.5f, 0.5f), 100f, 0, SpriteMeshType.FullRect, new Vector4(4, 4, 4, 4));
        }

        private void BuildCanvasRoot()
        {
            var go = new GameObject("SarhuHudCanvas");
            go.transform.SetParent(transform, false);
            go.layer = LayerMask.NameToLayer("UI");

            canvas = go.AddComponent<Canvas>();
            canvas.renderMode = uiCamera != null ? RenderMode.ScreenSpaceCamera : RenderMode.ScreenSpaceOverlay;
            canvas.worldCamera = uiCamera;
            canvas.planeDistance = 0.85f;
            canvas.sortingOrder = 100;

            var scaler = go.AddComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1440f, 900f);
            scaler.screenMatchMode = CanvasScaler.ScreenMatchMode.MatchWidthOrHeight;
            scaler.matchWidthOrHeight = 0.5f;

            go.AddComponent<GraphicRaycaster>();
            canvasRect = go.GetComponent<RectTransform>();
        }

        // =====================================================================
        // 1. 顶部极简标题与控制条（含冰河渡口快跳与骑步兵力波次统计）
        // =====================================================================

        private void BuildTopBar()
        {
            var bar = CreatePanel("TopBar", canvasRect, ColPaper);
            var rt = bar.rectTransform;
            rt.anchorMin = new Vector2(0f, 1f);
            rt.anchorMax = new Vector2(1f, 1f);
            rt.pivot = new Vector2(0.5f, 1f);
            rt.anchoredPosition = new Vector2(0f, -8f);
            rt.sizeDelta = new Vector2(-24f, 46f);

            // 左侧：标题徽印（304px）
            var titleText = CreateText("TitleText", rt, "1619 萨尔浒 · 浑河血战", 17, ColInk, TextAnchor.MiddleLeft, FontStyle.Bold);
            SetRect(titleText.rectTransform, new Vector2(0f, 0f), new Vector2(0f, 1f), new Vector2(0f, 0.5f), new Vector2(12f, 0f), new Vector2(204f, 0f));

            var sealBg = CreateSealBadge("PlayBadge", rt, ColMingRed, "真实地理 · 千人先锋", 11);
            SetRect(sealBg.rectTransform, new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), new Vector2(218f, 0f), new Vector2(118f, 24f));

            // 中段：先锋千人、半渡/南营、八旗敌军、斩敌与阶段
            topStatsText = CreateText("TopStatsText", rt, "先锋 1000/1000 · 半渡/南营 240 · 八旗 520 · 斩敌 0 · 阶段二 · 00:00", 12, ColInk, TextAnchor.MiddleCenter, FontStyle.Bold);
            SetRect(topStatsText.rectTransform, new Vector2(0f, 0f), new Vector2(0f, 1f), new Vector2(0f, 0.5f), new Vector2(340f, 0f), new Vector2(534f, 0f));

            // 右侧：7 个克制刻本功能按钮
            var btnGroup = new GameObject("TopButtons").AddComponent<RectTransform>();
            btnGroup.SetParent(rt, false);
            SetRect(btnGroup, new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(-10f, 0f), new Vector2(548f, 30f));

            var hlg = btnGroup.gameObject.AddComponent<HorizontalLayoutGroup>();
            hlg.spacing = 4f;
            hlg.childControlWidth = true;
            hlg.childControlHeight = true;
            hlg.childForceExpandWidth = true;
            hlg.childForceExpandHeight = true;

            CreateActionButton("BtnFocusFords", btnGroup, "浑河半渡", 12, new Color(0.84f, 0.87f, 0.89f, 0.96f), ColJinIndigo, () => callbacks.onFocusFords?.Invoke());
            CreateActionButton("BtnFocusCamp", btnGroup, "先锋阵[F]", 12, ColPaperDim, ColInk, () => callbacks.onFocusCamp?.Invoke());
            CreateActionButton("BtnFocusWithdraw", btnGroup, "萨尔浒营", 12, ColPaperDim, ColInk, () => callbacks.onFocusWithdraw?.Invoke());
            (inspectBtn, inspectBtnText) = CreateActionButton("BtnInspect", btnGroup, "审模[V]", 12, ColPaperDim, ColInk, () => callbacks.onToggleInspectMode?.Invoke());
            (_, muteBtnText) = CreateActionButton("BtnMute", btnGroup, "音效:开", 12, ColPaperDim, ColInk, () => callbacks.onToggleMute?.Invoke());
            (_, pauseBtnText) = CreateActionButton("BtnPause", btnGroup, "暂停", 12, ColPaperDim, ColInk, () => callbacks.onTogglePause?.Invoke());
            CreateActionButton("BtnReset", btnGroup, "重来", 12, new Color(0.87f, 0.78f, 0.72f, 0.96f), ColMingRed, () => callbacks.onReset?.Invoke());
        }

        // =====================================================================
        // 2. 左侧 9 支明军编队紧凑快捷卡栏（34px 高 × 9 + 3px 间距 = 330px，绝不撞左下详情卡）
        // =====================================================================

        private void BuildSquadQuickList()
        {
            var container = new GameObject("SquadQuickList").AddComponent<RectTransform>();
            container.SetParent(canvasRect, false);
            SetRect(container, new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(12f, -62f), new Vector2(236f, 334f));

            var vlg = container.gameObject.AddComponent<VerticalLayoutGroup>();
            vlg.spacing = 3f;
            vlg.childControlWidth = true;
            vlg.childControlHeight = false;
            vlg.childForceExpandWidth = true;
            vlg.childForceExpandHeight = false;

            for (int i = 0; i < MaxMingCards; i++)
            {
                var cardImg = CreatePanel($"SquadCard_{i + 1}", container, ColPaperCard);
                cardImg.rectTransform.sizeDelta = new Vector2(236f, 34f);
                var btn = cardImg.gameObject.AddComponent<Button>();
                btn.targetGraphic = cardImg;
                SetupButtonColors(btn);

                // 左侧选中竖条
                var accent = CreateSolidImage("Accent", cardImg.rectTransform, ColMingRed);
                SetRect(accent.rectTransform, new Vector2(0f, 0f), new Vector2(0f, 1f), new Vector2(0f, 0.5f), new Vector2(4f, 0f), new Vector2(3f, -8f));

                // 兵种单字小标（枪/盾/铳/骑）
                var typeBg = CreateSolidImage("TypeBadge", cardImg.rectTransform, ColMingRed);
                typeBg.sprite = sealSprite;
                typeBg.type = Image.Type.Sliced;
                SetRect(typeBg.rectTransform, new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), new Vector2(10f, 0f), new Vector2(20f, 20f));
                var typeTxt = CreateText("TypeText", typeBg.rectTransform, "枪", 11, ColPaperSolid, TextAnchor.MiddleCenter, FontStyle.Bold);
                StretchFill(typeTxt.rectTransform, 0f);

                // [1..9] + 队名（单行不换行）
                var nameTxt = CreateText("Name", cardImg.rectTransform, $"[{i + 1}] 明军编队", 11, ColInk, TextAnchor.MiddleLeft, FontStyle.Bold);
                nameTxt.horizontalOverflow = HorizontalWrapMode.Overflow;
                SetRect(nameTxt.rectTransform, new Vector2(0f, 0f), new Vector2(1f, 1f), new Vector2(0f, 0.5f), new Vector2(33f, 0f), new Vector2(-108f, 0f));

                // 人数（130/130）
                var countTxt = CreateText("Count", cardImg.rectTransform, "130/130", 10, ColInkMuted, TextAnchor.MiddleRight, FontStyle.Bold);
                SetRect(countTxt.rectTransform, new Vector2(1f, 0f), new Vector2(1f, 1f), new Vector2(1f, 0.5f), new Vector2(-32f, 0f), new Vector2(48f, 0f));

                // 单字秩序色标（稳/摇/危/溃/撤）
                var badgeImg = CreateSolidImage("OrderBadge", cardImg.rectTransform, ColSteady);
                badgeImg.sprite = sealSprite;
                badgeImg.type = Image.Type.Sliced;
                SetRect(badgeImg.rectTransform, new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(-6f, 0f), new Vector2(22f, 22f));

                var badgeTxt = CreateText("OrderText", badgeImg.rectTransform, "稳", 11, ColPaperSolid, TextAnchor.MiddleCenter, FontStyle.Bold);
                StretchFill(badgeTxt.rectTransform, 0f);

                var widgets = new SquadCardWidgets
                {
                    root = cardImg.gameObject,
                    bgImage = cardImg,
                    accentBar = accent,
                    typeBadgeBg = typeBg,
                    typeBadgeText = typeTxt,
                    nameText = nameTxt,
                    countText = countTxt,
                    orderBadgeBg = badgeImg,
                    orderBadgeText = badgeTxt
                };

                btn.onClick.AddListener(() =>
                {
                    if (!string.IsNullOrEmpty(widgets.squadId))
                    {
                        bool shift = Keyboard.current != null &&
                                     (Keyboard.current.leftShiftKey.isPressed || Keyboard.current.rightShiftKey.isPressed);
                        callbacks.onSelectSquad?.Invoke(widgets.squadId, shift);
                    }
                });

                squadCards.Add(widgets);
                cardImg.gameObject.SetActive(false);
            }
        }

        // =====================================================================
        // 3. 左下选中编队详情卡（全 7 兵种考据标注 + 多选拉横阵提示）
        // =====================================================================

        private void BuildSelectedSquadDetailCard()
        {
            var panel = CreatePanel("SelectedSquadDetail", canvasRect, ColPaper);
            detailPanel = panel.gameObject;
            var rt = panel.rectTransform;
            SetRect(rt, new Vector2(0f, 0f), new Vector2(0f, 0f), new Vector2(0f, 0f), new Vector2(12f, 12f), new Vector2(336f, 196f));

            detailTitleText = CreateText("DetailTitle", rt, "明军长兵一队", 15, ColInk, TextAnchor.MiddleLeft, FontStyle.Bold);
            SetRect(detailTitleText.rectTransform, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, 1f), new Vector2(12f, -10f), new Vector2(-94f, 24f));

            detailCountText = CreateText("DetailCount", rt, "24 / 24", 13, ColMingRed, TextAnchor.MiddleRight, FontStyle.Bold);
            SetRect(detailCountText.rectTransform, new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-12f, -10f), new Vector2(82f, 24f));

            var sep = CreateSolidImage("Sep1", rt, new Color(ColBronze.r, ColBronze.g, ColBronze.b, 0.55f));
            SetRect(sep.rectTransform, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0.5f, 1f), new Vector2(0f, -37f), new Vector2(-24f, 1.5f));

            detailLayerText = CreateText("DetailLayer", rt, "【合理复原】占位 · 明军长兵（无盾拒骑）", 12, ColMingRed, TextAnchor.MiddleLeft, FontStyle.Bold);
            SetRect(detailLayerText.rectTransform, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, 1f), new Vector2(12f, -42f), new Vector2(-24f, 18f));

            detailRoleText = CreateText("DetailRole", rt, "", 11, ColInkMuted, TextAnchor.UpperLeft, FontStyle.Normal);
            detailRoleText.horizontalOverflow = HorizontalWrapMode.Wrap;
            SetRect(detailRoleText.rectTransform, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, 1f), new Vector2(12f, -62f), new Vector2(-24f, 30f));

            var ordHeader = CreateText("OrderHeader", rt, "阵线秩序", 12, ColInk, TextAnchor.MiddleLeft, FontStyle.Bold);
            SetRect(ordHeader.rectTransform, new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(12f, -96f), new Vector2(72f, 18f));

            detailOrderLabelText = CreateText("OrderLabel", rt, "秩序稳定", 12, ColSteady, TextAnchor.MiddleRight, FontStyle.Bold);
            SetRect(detailOrderLabelText.rectTransform, new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-12f, -96f), new Vector2(120f, 18f));

            var segRow = new GameObject("OrderSegments").AddComponent<RectTransform>();
            segRow.SetParent(rt, false);
            SetRect(segRow, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0.5f, 1f), new Vector2(0f, -116f), new Vector2(-24f, 14f));
            var segHlg = segRow.gameObject.AddComponent<HorizontalLayoutGroup>();
            segHlg.spacing = 6f;
            segHlg.childControlWidth = true;
            segHlg.childControlHeight = true;
            segHlg.childForceExpandWidth = true;
            segHlg.childForceExpandHeight = true;

            for (int i = 0; i < 3; i++)
                detailOrderSegs[i] = CreateSolidImage($"Seg_{i}", segRow, ColSteady);

            detailCmdTerrainText = CreateText("CmdTerrain", rt, "指令：保持编队 · 守阵  |  留营高地内", 12, ColInk, TextAnchor.MiddleLeft, FontStyle.Normal);
            SetRect(detailCmdTerrainText.rectTransform, new Vector2(0f, 0f), new Vector2(1f, 0f), new Vector2(0f, 0f), new Vector2(12f, 40f), new Vector2(-24f, 20f));

            reloadBarRoot = new GameObject("ReloadBarRoot");
            var rrt = reloadBarRoot.AddComponent<RectTransform>();
            rrt.SetParent(rt, false);
            SetRect(rrt, new Vector2(0f, 0f), new Vector2(1f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 12f), new Vector2(-24f, 22f));

            var track = CreateSolidImage("ReloadTrack", rrt, ColTrackBg);
            StretchFill(track.rectTransform, 0f);

            reloadBarFill = CreateSolidImage("ReloadFill", rrt, ColPaleGold);
            reloadBarFill.rectTransform.anchorMin = new Vector2(0f, 0f);
            reloadBarFill.rectTransform.anchorMax = new Vector2(1f, 1f);
            reloadBarFill.rectTransform.pivot = new Vector2(0f, 0.5f);
            reloadBarFill.rectTransform.offsetMin = new Vector2(2f, 2f);
            reloadBarFill.rectTransform.offsetMax = new Vector2(-2f, -2f);

            reloadBarLabel = CreateText("ReloadLabel", rrt, "火绳鸟铳：齐射就绪", 11, ColInk, TextAnchor.MiddleCenter, FontStyle.Bold);
            StretchFill(reloadBarLabel.rectTransform, 0f);
            reloadBarRoot.SetActive(false);
        }

        // =====================================================================
        // 4. 底部中栏 4 联命令区 + 升级操作提示
        // =====================================================================

        private void BuildBottomCommandBar()
        {
            var panel = CreatePanel("BottomCommandBar", canvasRect, ColPaper);
            var rt = panel.rectTransform;
            SetRect(rt, new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 12f), new Vector2(536f, 94f));

            var btnRow = new GameObject("CmdBtnRow").AddComponent<RectTransform>();
            btnRow.SetParent(rt, false);
            SetRect(btnRow, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0.5f, 1f), new Vector2(0f, -10f), new Vector2(-22f, 52f));

            var hlg = btnRow.gameObject.AddComponent<HorizontalLayoutGroup>();
            hlg.spacing = 8f;
            hlg.childControlWidth = true;
            hlg.childControlHeight = true;
            hlg.childForceExpandWidth = true;
            hlg.childForceExpandHeight = true;

            AddCommandButton(btnRow, SquadCommand.Move, "移动 / 拉横阵\n(右键点击或拖拽)", ColPaperDim, ColInk);
            AddCommandButton(btnRow, SquadCommand.Stop, "停止\n(Shift+S)", ColPaperDim, ColInk);
            AddCommandButton(btnRow, SquadCommand.HoldFormation, "保持编队\n(H)", ColPaperDim, ColInk);
            AddCommandButton(btnRow, SquadCommand.Withdraw, "沿通路撤离\n(R)", new Color(0.902f, 0.800f, 0.576f, 0.96f), ColInk);

            var hintText = CreateText(
                "ControlHint",
                rt,
                "左键框选 · 右键移/拖拉阵线 · 1-9编队 · 0全选 · 滚轮/WASD/QE · V审模(Tab切7兵种)",
                11,
                ColInkMuted,
                TextAnchor.MiddleCenter,
                FontStyle.Normal
            );
            SetRect(hintText.rectTransform, new Vector2(0f, 0f), new Vector2(1f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 8f), new Vector2(-16f, 20f));
        }

        private void AddCommandButton(RectTransform parent, SquadCommand cmd, string label, Color baseCol, Color textCol)
        {
            var (btn, _) = CreateActionButton("Cmd_" + cmd, parent, label, 12, baseCol, textCol, () => callbacks.onCommand?.Invoke(cmd));
            cmdButtonBgs[cmd] = btn.GetComponent<Image>();
        }

        // =====================================================================
        // 5. 右上宣纸卷轴战报槽
        // =====================================================================

        private void BuildDispatchScrollPanel()
        {
            var panel = CreatePanel("DispatchScrollPanel", canvasRect, ColPaper);
            dispatchPanelRect = panel.rectTransform;
            SetRect(dispatchPanelRect, new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-12f, -62f), new Vector2(368f, 256f));

            var header = CreateSolidImage("DispatchHeader", dispatchPanelRect, new Color(ColPaperDim.r, ColPaperDim.g, ColPaperDim.b, 0.95f));
            SetRect(header.rectTransform, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0.5f, 1f), new Vector2(0f, -6f), new Vector2(-12f, 28f));

            var headerTitle = CreateText("DispatchTitle", header.rectTransform, "军情卷轴 · 西路杜松军浑河血战 · 史实五阶段战报", 11, ColInk, TextAnchor.MiddleLeft, FontStyle.Bold);
            SetRect(headerTitle.rectTransform, new Vector2(0f, 0f), new Vector2(1f, 1f), new Vector2(0f, 0.5f), new Vector2(6f, 0f), new Vector2(-56f, 0f));

            var (_, toggleTxt) = CreateActionButton("BtnToggleDispatch", header.rectTransform, "收卷", 11, ColPaper, ColBronze, ToggleDispatchCollapse);
            dispatchToggleText = toggleTxt;
            var btnRt = toggleTxt.transform.parent as RectTransform;
            if (btnRt != null)
                SetRect(btnRt, new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(-4f, 0f), new Vector2(44f, 22f));

            dispatchScrollRoot = new GameObject("DispatchScrollView");
            var scrollRt = dispatchScrollRoot.AddComponent<RectTransform>();
            scrollRt.SetParent(dispatchPanelRect, false);
            scrollRt.anchorMin = new Vector2(0f, 0f);
            scrollRt.anchorMax = new Vector2(1f, 1f);
            scrollRt.offsetMin = new Vector2(8f, 8f);
            scrollRt.offsetMax = new Vector2(-8f, -38f);

            var scrollRect = dispatchScrollRoot.AddComponent<ScrollRect>();
            scrollRect.horizontal = false;
            scrollRect.vertical = true;
            scrollRect.movementType = ScrollRect.MovementType.Clamped;
            scrollRect.scrollSensitivity = 22f;

            var viewport = new GameObject("Viewport").AddComponent<RectTransform>();
            viewport.SetParent(scrollRt, false);
            StretchFill(viewport, 0f);
            var maskImg = viewport.gameObject.AddComponent<Image>();
            maskImg.color = new Color(1f, 1f, 1f, 0.01f);
            var mask = viewport.gameObject.AddComponent<Mask>();
            mask.showMaskGraphic = false;

            dispatchContentRect = new GameObject("Content").AddComponent<RectTransform>();
            dispatchContentRect.SetParent(viewport, false);
            dispatchContentRect.anchorMin = new Vector2(0f, 1f);
            dispatchContentRect.anchorMax = new Vector2(1f, 1f);
            dispatchContentRect.pivot = new Vector2(0.5f, 1f);
            dispatchContentRect.anchoredPosition = Vector2.zero;
            dispatchContentRect.sizeDelta = Vector2.zero;

            var vlg = dispatchContentRect.gameObject.AddComponent<VerticalLayoutGroup>();
            vlg.spacing = 6f;
            vlg.padding = new RectOffset(2, 2, 2, 4);
            vlg.childControlWidth = true;
            vlg.childControlHeight = true;
            vlg.childForceExpandWidth = true;
            vlg.childForceExpandHeight = false;

            var fitter = dispatchContentRect.gameObject.AddComponent<ContentSizeFitter>();
            fitter.verticalFit = ContentSizeFitter.FitMode.PreferredSize;

            scrollRect.viewport = viewport;
            scrollRect.content = dispatchContentRect;
        }

        private void ToggleDispatchCollapse()
        {
            dispatchCollapsed = !dispatchCollapsed;
            if (dispatchScrollRoot != null) dispatchScrollRoot.SetActive(!dispatchCollapsed);
            if (dispatchPanelRect != null)
                dispatchPanelRect.sizeDelta = new Vector2(368f, dispatchCollapsed ? 40f : 256f);
            if (dispatchToggleText != null)
                dispatchToggleText.text = dispatchCollapsed ? "展卷" : "收卷";
        }

        // =====================================================================
        // 6. 右下 200×200 雪寒山河动态舆图小地图
        // =====================================================================

        private void BuildMinimapPanel()
        {
            var panel = CreatePanel("MinimapPanel", canvasRect, ColPaper);
            var rt = panel.rectTransform;
            SetRect(rt, new Vector2(1f, 0f), new Vector2(1f, 0f), new Vector2(1f, 0f), new Vector2(-12f, 12f), new Vector2(224f, 244f));

            var header = CreateText("MinimapTitle", rt, "雪寒山河舆图", 12, ColInk, TextAnchor.MiddleLeft, FontStyle.Bold);
            SetRect(header.rectTransform, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, 1f), new Vector2(12f, -6f), new Vector2(-24f, 20f));

            var legend = CreateText("MinimapLegend", rt, "<color=#9D2B22>■◆明</color> <color=#284666>▲◆金</color>", 11, ColInk, TextAnchor.MiddleRight, FontStyle.Bold);
            SetRect(legend.rectTransform, new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-10f, -6f), new Vector2(100f, 20f));

            var mapGo = new GameObject("MinimapImage");
            var mapRt = mapGo.AddComponent<RectTransform>();
            mapRt.SetParent(rt, false);
            SetRect(mapRt, new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 10f), new Vector2(MinimapRes, MinimapRes));

            minimapRaw = mapGo.AddComponent<RawImage>();
            minimapRaw.raycastTarget = true;

            var catcher = mapGo.AddComponent<MinimapPointerCatcher>();
            catcher.targetRect = mapRt;
            catcher.uiCam = uiCamera;
            catcher.onNavigate = (wx, wz) => callbacks.onMinimapNavigate?.Invoke(wx, wz);

            BakeMinimapBaseTexture();
            minimapRaw.texture = minimapTex;
        }

        private void BakeMinimapBaseTexture()
        {
            minimapTex = new Texture2D(MinimapRes, MinimapRes, TextureFormat.RGBA32, false)
            {
                filterMode = FilterMode.Bilinear,
                wrapMode = TextureWrapMode.Clamp
            };
            minimapBasePixels = new Color32[MinimapRes * MinimapRes];
            minimapWorkPixels = new Color32[MinimapRes * MinimapRes];

            Color frostEarth = new Color(0.755f, 0.718f, 0.642f, 1f);
            Color snowHigh = new Color(0.902f, 0.914f, 0.922f, 1f);
            Color rockRidge = new Color(0.355f, 0.415f, 0.455f, 1f);
            Color contourInk = new Color(0.320f, 0.360f, 0.395f, 1f);
            Color iceRiverDeep = new Color(0.455f, 0.625f, 0.745f, 1f);
            Color iceRiverEdge = new Color(0.745f, 0.835f, 0.895f, 1f);
            Color fordGravel = new Color(0.810f, 0.748f, 0.615f, 1f);
            Color pineForest = new Color(0.505f, 0.568f, 0.525f, 1f);
            Color pathGold = new Color(0.851f, 0.655f, 0.290f, 1f);
            Color woodBrown = new Color(0.420f, 0.275f, 0.145f, 1f);
            Color campInk = new Color(0.305f, 0.245f, 0.190f, 1f);

            for (int py = 0; py < MinimapRes; py++)
            {
                float v = py / (float)(MinimapRes - 1);
                float wz = Mathf.Lerp(SarhuWorld.Half, -SarhuWorld.Half, v);

                for (int px = 0; px < MinimapRes; px++)
                {
                    float u = px / (float)(MinimapRes - 1);
                    float wx = Mathf.Lerp(-SarhuWorld.Half, SarhuWorld.Half, u);

                    float h = SarhuTerrainMath.SampleHeight(wx, wz);
                    float slope = SarhuTerrainMath.SampleSlope(wx, wz);
                    float snow = SarhuTerrainMath.SampleSnowWeight(wx, wz);
                    float riverDist = SarhuTerrainMath.SampleRiverSignedDist(wx, wz);

                    // 1. 雪原白灰高地与裸露青灰岩脊
                    float elevT = Mathf.Clamp01((h + 4f) / 48f);
                    Color col = Color.Lerp(frostEarth, snowHigh, Mathf.Clamp01(snow * 0.85f + elevT * 0.20f));

                    float rockMask = Mathf.Clamp01((slope - 0.34f) / 0.35f);
                    col = Color.Lerp(col, rockRidge, rockMask * 0.82f);

                    // 2. 雪松林墨晕
                    if (SarhuTerrainMath.IsInForestZone(wx, wz))
                    {
                        col = Color.Lerp(col, pineForest, 0.56f);
                    }

                    // 3. 山脊等高线（每 4.6m 一道清冷深青墨线）
                    if (riverDist > 2f)
                    {
                        float mod = Mathf.Abs(h % 4.6f);
                        if (mod < 0.22f)
                        {
                            col = Color.Lerp(col, contourInk, 0.36f);
                        }
                    }

                    // 4. 半封冻蜿蜒冰河与南北砂砾浅渡口
                    if (riverDist < 2.2f)
                    {
                        bool inFord = SarhuTerrainMath.IsInRiverFord(wx, wz);
                        if (inFord)
                        {
                            col = Color.Lerp(iceRiverEdge, fordGravel, 0.68f);
                        }
                        else if (SarhuTerrainMath.IsDeepWater(wx, wz))
                        {
                            col = iceRiverDeep;
                        }
                        else
                        {
                            col = Color.Lerp(iceRiverDeep, iceRiverEdge, 0.65f);
                        }
                    }

                    // 5. 西南淡金撤离峡谷与撤离出口圈
                    float dPath = SarhuTerrainMath.DistToPath(wx, wz, SarhuWorld.WithdrawalWaypoints);
                    if (dPath < 10.5f)
                    {
                        float t = 1f - dPath / 10.5f;
                        col = Color.Lerp(col, pathGold, 0.55f * t);
                    }

                    float dEvac = Vector2.Distance(new Vector2(wx, wz), SarhuWorld.EvacCenter);
                    if (dEvac <= SarhuWorld.EvacRadius)
                    {
                        float rim = Mathf.Abs(dEvac - SarhuWorld.EvacRadius) < 2.4f ? 0.88f : 0.30f;
                        col = Color.Lerp(col, pathGold, rim);
                    }

                    // 6. 扩建留营营界与木栅弧段
                    float dCamp = Vector2.Distance(new Vector2(wx, wz), SarhuWorld.CampCenter);
                    if (Mathf.Abs(dCamp - SarhuWorld.CampRadius) < 1.9f)
                    {
                        float ang = Mathf.Atan2(wz - SarhuWorld.CampCenter.y, wx - SarhuWorld.CampCenter.x);
                        if (Mathf.Sin(ang * 18f) > -0.15f)
                            col = Color.Lerp(col, campInk, 0.72f);
                    }

                    for (int a = 0; a < SarhuWorld.PalisadeArcs.Length; a++)
                    {
                        PalisadeArc arc = SarhuWorld.PalisadeArcs[a];
                        if (Mathf.Abs(dCamp - arc.radius) < 2.4f)
                        {
                            float ang = Mathf.Atan2(wz - SarhuWorld.CampCenter.y, wx - SarhuWorld.CampCenter.x);
                            if (ang >= arc.startAngle && ang <= arc.endAngle)
                                col = woodBrown;
                        }
                    }

                    if (px == 0 || py == 0 || px == MinimapRes - 1 || py == MinimapRes - 1)
                        col = ColBronze;

                    minimapBasePixels[py * MinimapRes + px] = (Color32)col;
                }
            }

            Array.Copy(minimapBasePixels, minimapWorkPixels, minimapBasePixels.Length);
            minimapTex.SetPixels32(minimapWorkPixels);
            minimapTex.Apply(false, false);
        }

        // =====================================================================
        // 7. 框选矩形与结算刻本遮罩
        // =====================================================================

        private void BuildDragSelectionBox()
        {
            dragBoxGo = new GameObject("DragSelectionBox");
            dragBoxRectTransform = dragBoxGo.AddComponent<RectTransform>();
            dragBoxRectTransform.SetParent(canvasRect, false);
            dragBoxRectTransform.anchorMin = new Vector2(0.5f, 0.5f);
            dragBoxRectTransform.anchorMax = new Vector2(0.5f, 0.5f);
            dragBoxRectTransform.pivot = new Vector2(0f, 0f);

            var img = dragBoxGo.AddComponent<Image>();
            img.sprite = dragSprite;
            img.type = Image.Type.Sliced;
            img.raycastTarget = false;
            dragBoxGo.SetActive(false);
        }

        private void BuildOutcomeModal()
        {
            outcomeOverlay = new GameObject("OutcomeOverlay");
            var overlayRt = outcomeOverlay.AddComponent<RectTransform>();
            overlayRt.SetParent(canvasRect, false);
            StretchFill(overlayRt, 0f);

            var backdrop = outcomeOverlay.AddComponent<Image>();
            backdrop.color = new Color(0.08f, 0.07f, 0.06f, 0.72f);

            var card = CreatePanel("OutcomeCard", overlayRt, ColPaperSolid);
            SetRect(card.rectTransform, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(640f, 396f));

            var badgeImg = CreateSealBadge("OutcomeBadge", card.rectTransform, ColMingRed, "【玩法改编】局部脱离达成", 13);
            SetRect(badgeImg.rectTransform, new Vector2(0.5f, 1f), new Vector2(0.5f, 1f), new Vector2(0.5f, 1f), new Vector2(0f, -22f), new Vector2(268f, 30f));
            outcomeBadgeText = badgeImg.GetComponentInChildren<Text>();

            outcomeTitleText = CreateText("OutcomeTitle", card.rectTransform, "山河局部编队已沿西南雪谷撤出", 23, ColInk, TextAnchor.MiddleCenter, FontStyle.Bold);
            SetRect(outcomeTitleText.rectTransform, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0.5f, 1f), new Vector2(0f, -62f), new Vector2(-48f, 34f));

            outcomeBodyText = CreateText("OutcomeBody", card.rectTransform, "", 14, ColInk, TextAnchor.UpperLeft, FontStyle.Normal);
            outcomeBodyText.horizontalOverflow = HorizontalWrapMode.Wrap;
            SetRect(outcomeBodyText.rectTransform, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0.5f, 1f), new Vector2(0f, -104f), new Vector2(-56f, 76f));

            outcomeStatsText = CreateText("OutcomeStats", card.rectTransform, "", 14, ColMingRed, TextAnchor.MiddleCenter, FontStyle.Bold);
            SetRect(outcomeStatsText.rectTransform, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0.5f, 1f), new Vector2(0f, -188f), new Vector2(-56f, 26f));

            var histBox = CreateSolidImage("HistoricalNoteBox", card.rectTransform, new Color(ColPaperDim.r, ColPaperDim.g, ColPaperDim.b, 0.96f));
            SetRect(histBox.rectTransform, new Vector2(0f, 0f), new Vector2(1f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 74f), new Vector2(-52f, 92f));

            outcomeHistoryText = CreateText("HistoricalNoteText", histBox.rectTransform, "", 12, ColInkMuted, TextAnchor.MiddleLeft, FontStyle.Normal);
            outcomeHistoryText.horizontalOverflow = HorizontalWrapMode.Wrap;
            StretchFill(outcomeHistoryText.rectTransform, 10f);

            var (_, resetTxt) = CreateActionButton("BtnOutcomeReset", card.rectTransform, "重整留营 · 再战一次", 15, ColMingRed, ColPaperSolid, () => callbacks.onReset?.Invoke());
            var resetRt = resetTxt.transform.parent as RectTransform;
            if (resetRt != null)
                SetRect(resetRt, new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 18f), new Vector2(214f, 40f));

            outcomeOverlay.SetActive(false);
        }

        // =====================================================================
        // 每帧刷新逻辑
        // =====================================================================

        private void UpdateTopBar(SimulationSnapshot state, bool inspectMode, bool muted)
        {
            int mingCavAlive = 0;
            for (int i = 0; i < state.squads.Count; i++)
            {
                SquadSnapshot sq = state.squads[i];
                if (sq.faction == Faction.Ming && !sq.evacuated && sq.isCavalry)
                    mingCavAlive += sq.aliveCount;
            }

            int mins = Mathf.FloorToInt(state.timeSec / 60f);
            int secs = Mathf.FloorToInt(state.timeSec % 60f);
            string stageTag = state.battleStage == 5 ? "阶段五·四面合围"
                            : state.battleStage == 4 ? (state.nightTorchIntensity > 0.2f ? "阶段四·明兵举火" : "阶段四·狂风黄沙")
                            : state.battleStage == 3 ? "阶段三·半渡受袭"
                            : "阶段二·强渡浑河";

            topStatsText.text =
                $"<color=#9D2B22>先锋 {state.mingAlive}/{state.mingInitial}</color> · " +
                $"<color=#8C6B3F>半渡/南营 {state.halfCrossingAlive}</color> · " +
                $"<color=#284666>八旗 {state.jinAlive}</color> · " +
                $"<color=#9D2B22>斩敌 {state.jinKills}</color> · {stageTag} · {mins:00}:{secs:00}";

            inspectBtnText.text = inspectMode ? "退出审模" : "审模[V]";
            inspectBtn.GetComponent<Image>().color = inspectMode ? new Color(0.89f, 0.77f, 0.54f, 0.96f) : ColPaperDim;

            muteBtnText.text = muted ? "音效:关" : "音效:开";
            pauseBtnText.text = state.paused ? "继续" : "暂停";
        }

        private void UpdateSquadQuickList(SimulationSnapshot state)
        {
            int cardIdx = 0;
            for (int i = 0; i < state.squads.Count && cardIdx < squadCards.Count; i++)
            {
                SquadSnapshot sq = state.squads[i];
                if (sq.faction != Faction.Ming || !sq.isVanguardPlayer) continue;

                SquadCardWidgets w = squadCards[cardIdx];
                w.squadId = sq.id;
                w.root.SetActive(true);
                w.typeBadgeText.text = GetUnitShortGlyph(sq.unitType);
                w.typeBadgeBg.color = sq.isCavalry ? ColBronze : ColMingRed;
                w.nameText.text = $"[{cardIdx + 1}] {sq.name}";
                w.countText.text = sq.evacuated ? "已撤" : $"{sq.aliveCount}/{sq.initialCount}";

                if (sq.evacuated)
                {
                    w.orderBadgeBg.color = ColEvac;
                    w.orderBadgeText.text = "撤";
                }
                else
                {
                    w.orderBadgeBg.color = GetOrderColor(sq.orderState);
                    w.orderBadgeText.text = GetOrderShort(sq.orderState);
                }

                w.bgImage.color = sq.selected ? new Color(0.925f, 0.855f, 0.710f, 0.96f) : ColPaperCard;
                w.accentBar.color = sq.selected ? ColPaleGold : (sq.evacuated ? ColEvac : ColMingRed);
                cardIdx++;
            }

            for (int j = cardIdx; j < squadCards.Count; j++)
            {
                squadCards[j].root.SetActive(false);
            }
        }

        private void UpdateSelectedDetailAndCommands(SimulationSnapshot state)
        {
            SquadSnapshot? primary = null;
            int selectedCount = 0;
            int selectedTotalAlive = 0;

            for (int i = 0; i < state.squads.Count; i++)
            {
                SquadSnapshot sq = state.squads[i];
                if (sq.faction == Faction.Ming && sq.selected && !sq.evacuated && sq.aliveCount > 0)
                {
                    if (!primary.HasValue) primary = sq;
                    selectedCount++;
                    selectedTotalAlive += sq.aliveCount;
                }
            }

            if (!primary.HasValue)
            {
                for (int i = 0; i < state.squads.Count; i++)
                {
                    if (state.squads[i].faction == Faction.Ming && !state.squads[i].evacuated && state.squads[i].aliveCount > 0)
                    {
                        primary = state.squads[i];
                        break;
                    }
                }
            }

            if (!primary.HasValue)
            {
                detailPanel.SetActive(false);
                return;
            }

            detailPanel.SetActive(true);
            SquadSnapshot s = primary.Value;
            UnitLoreLabel lore = SarhuDispatches.GetUnitLore(s.unitType);

            if (selectedCount > 1)
            {
                detailTitleText.text = $"已选 {selectedCount} 队 · 可右键拖拽拉横阵";
                detailCountText.text = $"共 {selectedTotalAlive} 众";
            }
            else
            {
                detailTitleText.text = s.name;
                detailCountText.text = s.isCavalry ? $"{s.aliveCount}/{s.initialCount} 骑" : $"{s.aliveCount}/{s.initialCount} 人";
            }

            detailLayerText.text = $"{lore.evidenceTag} · {lore.name}";
            detailRoleText.text = lore.role;

            Color ordCol = GetOrderColor(s.orderState);
            detailOrderLabelText.text = GetOrderFullLabel(s.orderState);
            detailOrderLabelText.color = ordCol;

            int litSegs = s.orderState == OrderState.Steady ? 3
                        : s.orderState == OrderState.Shaken ? 2
                        : s.orderState == OrderState.Wavering ? 1 : 0;

            for (int i = 0; i < 3; i++)
            {
                if (s.orderState == OrderState.Routed)
                    detailOrderSegs[i].color = new Color(ColRouted.r, ColRouted.g, ColRouted.b, 0.45f);
                else
                    detailOrderSegs[i].color = i < litSegs ? ordCol : ColTrackBg;
            }

            string terrainTag = s.inFord ? "冰河浅渡"
                              : s.onWithdrawalPath ? "西南撤离谷"
                              : s.inCamp ? "留营高地内"
                              : s.inForest ? "雪松林缘" : "雪寒山坡";
            detailCmdTerrainText.text = $"指令：{GetFullCommandLabel(s.command)}  |  {terrainTag}";

            if (s.unitType == UnitType.MingMatchlock)
            {
                reloadBarRoot.SetActive(true);
                float ready = Mathf.Clamp01(s.volleyReady);
                reloadBarFill.rectTransform.anchorMax = new Vector2(Mathf.Max(0.03f, ready), 1f);
                reloadBarFill.color = ready >= 0.99f ? ColPaleGold : new Color(0.70f, 0.56f, 0.35f, 0.95f);
                reloadBarLabel.text = ready >= 0.99f ? "火绳鸟铳：齐射就绪" : $"火绳鸟铳装填中 ({Mathf.RoundToInt(ready * 100f)}%)";
            }
            else
            {
                reloadBarRoot.SetActive(false);
            }

            foreach (var kv in cmdButtonBgs)
            {
                bool active = selectedCount > 0 && s.command == kv.Key;
                if (kv.Key == SquadCommand.Withdraw)
                {
                    kv.Value.color = active
                        ? new Color(0.91f, 0.74f, 0.42f, 0.98f)
                        : new Color(0.902f, 0.800f, 0.576f, 0.96f);
                }
                else
                {
                    kv.Value.color = active ? new Color(0.89f, 0.81f, 0.66f, 0.98f) : ColPaperDim;
                }
            }
        }

        private void UpdateDispatches(SimulationSnapshot state)
        {
            if (state.reports.Count == lastReportCount) return;
            lastReportCount = state.reports.Count;

            for (int i = dispatchContentRect.childCount - 1; i >= 0; i--)
                Destroy(dispatchContentRect.GetChild(i).gameObject);

            for (int i = state.reports.Count - 1; i >= 0; i--)
            {
                DispatchReport rep = state.reports[i];
                var item = CreateSolidImage($"Report_{i}", dispatchContentRect,
                    rep.urgent ? new Color(0.918f, 0.855f, 0.780f, 0.95f) : new Color(0.902f, 0.862f, 0.788f, 0.90f));
                var vlg = item.gameObject.AddComponent<VerticalLayoutGroup>();
                vlg.padding = new RectOffset(8, 8, 6, 6);
                vlg.spacing = 3f;
                vlg.childControlWidth = true;
                vlg.childControlHeight = true;
                vlg.childForceExpandWidth = true;
                vlg.childForceExpandHeight = false;

                int mins = Mathf.FloorToInt(rep.timeSec / 60f);
                int secs = Mathf.FloorToInt(rep.timeSec % 60f);
                string tagHex = rep.tag == "玩法改编" ? "#8C5A16"
                              : rep.tag == "史实背景" ? "#284666" : "#9D2B22";

                var titleTxt = CreateText(
                    "RepTitle",
                    item.rectTransform,
                    $"<color={tagHex}>【{rep.tag}】</color> {rep.title}  <color=#5E5448>{mins:00}:{secs:00}</color>",
                    12,
                    ColInk,
                    TextAnchor.UpperLeft,
                    FontStyle.Bold
                );
                titleTxt.horizontalOverflow = HorizontalWrapMode.Wrap;
                titleTxt.verticalOverflow = VerticalWrapMode.Overflow;

                var bodyTxt = CreateText("RepBody", item.rectTransform, rep.body, 11, ColInkMuted, TextAnchor.UpperLeft, FontStyle.Normal);
                bodyTxt.horizontalOverflow = HorizontalWrapMode.Wrap;
                bodyTxt.verticalOverflow = VerticalWrapMode.Overflow;
            }

            LayoutRebuilder.ForceRebuildLayoutImmediate(dispatchContentRect);
        }

        private void UpdateMinimap(SimulationSnapshot state, Vector3 camTarget, float camDist)
        {
            if (minimapTex == null || Time.unscaledTime - lastMinimapRefreshTime < 0.075f) return;
            lastMinimapRefreshTime = Time.unscaledTime;

            Array.Copy(minimapBasePixels, minimapWorkPixels, minimapBasePixels.Length);

            Color32 cMing = (Color32)ColMingRed;
            Color32 cJin = (Color32)ColJinIndigo;
            Color32 cGold = (Color32)ColPaleGold;
            Color32 cCam = (Color32)ColInk;

            for (int i = 0; i < state.squads.Count; i++)
            {
                SquadSnapshot sq = state.squads[i];
                if (sq.evacuated || sq.aliveCount <= 0) continue;

                WorldToMinimap(sq.center.x, sq.center.z, out int mx, out int my);
                if (sq.faction == Faction.Ming)
                {
                    if (sq.isCavalry)
                    {
                        if (sq.selected) DrawDiamond(mx, my, 5, cGold);
                        DrawDiamond(mx, my, 4, cMing);
                    }
                    else
                    {
                        if (sq.selected) DrawSquare(mx, my, 4, cGold);
                        DrawSquare(mx, my, 3, cMing);
                    }
                }
                else
                {
                    if (sq.isCavalry)
                        DrawDiamond(mx, my, 4, cJin);
                    else
                        DrawTriangle(mx, my, 3, cJin);
                }
            }

            WorldToMinimap(camTarget.x, camTarget.z, out int cx, out int cy);
            int halfW = Mathf.Clamp(Mathf.RoundToInt(camDist * 0.30f), 7, 48);
            int halfH = Mathf.Clamp(Mathf.RoundToInt(camDist * 0.20f), 5, 34);
            DrawRectOutline(cx - halfW, cy - halfH, cx + halfW, cy + halfH, cCam);

            minimapTex.SetPixels32(minimapWorkPixels);
            minimapTex.Apply(false, false);
        }

        private void UpdateDragSelectionBox(Rect? dragBoxRect)
        {
            if (!dragBoxRect.HasValue || dragBoxRect.Value.width < 4f || dragBoxRect.Value.height < 4f)
            {
                if (dragBoxGo.activeSelf) dragBoxGo.SetActive(false);
                return;
            }

            Rect r = dragBoxRect.Value;
            Vector2 pMinScreen = new Vector2(r.xMin, r.yMin);
            Vector2 pMaxScreen = new Vector2(r.xMax, r.yMax);

            if (RectTransformUtility.ScreenPointToLocalPointInRectangle(canvasRect, pMinScreen, uiCamera, out Vector2 localMin) &&
                RectTransformUtility.ScreenPointToLocalPointInRectangle(canvasRect, pMaxScreen, uiCamera, out Vector2 localMax))
            {
                dragBoxGo.SetActive(true);
                dragBoxRectTransform.anchoredPosition = localMin;
                dragBoxRectTransform.sizeDelta = new Vector2(
                    Mathf.Max(2f, localMax.x - localMin.x),
                    Mathf.Max(2f, localMax.y - localMin.y)
                );
            }
        }

        private void UpdateOutcomeModal(SimulationSnapshot state)
        {
            if (state.outcome == BattleOutcome.Ongoing)
            {
                if (outcomeOverlay.activeSelf) outcomeOverlay.SetActive(false);
                lastShownOutcome = BattleOutcome.Ongoing;
                return;
            }

            if (lastShownOutcome != state.outcome || !outcomeOverlay.activeSelf)
            {
                lastShownOutcome = state.outcome;
                OutcomeCopy copy = SarhuDispatches.GetOutcomeCopy(state.outcome);
                outcomeBadgeText.text = copy.badge;
                outcomeTitleText.text = copy.title;
                outcomeBodyText.text = copy.body;
                int mins = Mathf.FloorToInt(state.timeSec / 60f);
                int secs = Mathf.FloorToInt(state.timeSec % 60f);
                outcomeStatsText.text = $"先锋孤军坚守：{mins:00}:{secs:00}  ·  累计斩灭八旗：{state.jinKills} 人  ·  西路杜松军全军殉国";
                outcomeHistoryText.text = copy.historicalNote;
                outcomeOverlay.SetActive(true);
            }
        }

        // =====================================================================
        // 小地图像素绘制工具（步兵方/三角 vs 骑兵菱形）
        // =====================================================================

        private static void WorldToMinimap(float wx, float wz, out int px, out int py)
        {
            float u = Mathf.InverseLerp(-SarhuWorld.Half, SarhuWorld.Half, wx);
            float v = Mathf.InverseLerp(SarhuWorld.Half, -SarhuWorld.Half, wz);
            px = Mathf.Clamp(Mathf.RoundToInt(u * (MinimapRes - 1)), 1, MinimapRes - 2);
            py = Mathf.Clamp(Mathf.RoundToInt(v * (MinimapRes - 1)), 1, MinimapRes - 2);
        }

        private void SetMinimapPixel(int x, int y, Color32 c)
        {
            if (x >= 1 && x < MinimapRes - 1 && y >= 1 && y < MinimapRes - 1)
                minimapWorkPixels[y * MinimapRes + x] = c;
        }

        private void DrawSquare(int cx, int cy, int r, Color32 c)
        {
            for (int dy = -r; dy <= r; dy++)
                for (int dx = -r; dx <= r; dx++)
                    SetMinimapPixel(cx + dx, cy + dy, c);
        }

        private void DrawDiamond(int cx, int cy, int r, Color32 c)
        {
            for (int dy = -r; dy <= r; dy++)
            {
                int span = r - Mathf.Abs(dy);
                for (int dx = -span; dx <= span; dx++)
                    SetMinimapPixel(cx + dx, cy + dy, c);
            }
        }

        private void DrawTriangle(int cx, int cy, int r, Color32 c)
        {
            for (int dy = -r; dy <= r; dy++)
            {
                int half = Mathf.RoundToInt((r - dy) * 0.6f);
                for (int dx = -half; dx <= half; dx++)
                    SetMinimapPixel(cx + dx, cy + dy, c);
            }
        }

        private void DrawRectOutline(int x0, int y0, int x1, int y1, Color32 c)
        {
            for (int x = x0; x <= x1; x++)
            {
                SetMinimapPixel(x, y0, c);
                SetMinimapPixel(x, y1, c);
            }
            for (int y = y0; y <= y1; y++)
            {
                SetMinimapPixel(x0, y, c);
                SetMinimapPixel(x1, y, c);
            }
        }

        // =====================================================================
        // uGUI 构建辅助函数
        // =====================================================================

        private Image CreatePanel(string name, RectTransform parent, Color tint)
        {
            var go = new GameObject(name);
            var rt = go.AddComponent<RectTransform>();
            rt.SetParent(parent, false);
            var img = go.AddComponent<Image>();
            img.sprite = panelSprite;
            img.type = Image.Type.Sliced;
            img.color = tint;
            return img;
        }

        private Image CreateSolidImage(string name, RectTransform parent, Color color)
        {
            var go = new GameObject(name);
            var rt = go.AddComponent<RectTransform>();
            rt.SetParent(parent, false);
            var img = go.AddComponent<Image>();
            img.color = color;
            return img;
        }

        private Image CreateSealBadge(string name, RectTransform parent, Color bgCol, string label, int fontSize)
        {
            var img = CreateSolidImage(name, parent, bgCol);
            img.sprite = sealSprite;
            img.type = Image.Type.Sliced;
            var txt = CreateText("SealLabel", img.rectTransform, label, fontSize, ColPaperSolid, TextAnchor.MiddleCenter, FontStyle.Bold);
            StretchFill(txt.rectTransform, 2f);
            return img;
        }

        private Text CreateText(string name, RectTransform parent, string content, int fontSize, Color color, TextAnchor align, FontStyle style)
        {
            var go = new GameObject(name);
            var rt = go.AddComponent<RectTransform>();
            rt.SetParent(parent, false);
            var txt = go.AddComponent<Text>();
            txt.font = zhFont;
            txt.fontSize = fontSize;
            txt.color = color;
            txt.alignment = align;
            txt.fontStyle = style;
            txt.supportRichText = true;
            txt.text = content;
            txt.raycastTarget = false;
            return txt;
        }

        private (Button, Text) CreateActionButton(
            string name,
            RectTransform parent,
            string label,
            int fontSize,
            Color bgCol,
            Color textCol,
            Action onClick)
        {
            var img = CreatePanel(name, parent, bgCol);
            var btn = img.gameObject.AddComponent<Button>();
            btn.targetGraphic = img;
            SetupButtonColors(btn);
            if (onClick != null)
                btn.onClick.AddListener(() => onClick());

            var txt = CreateText("Label", img.rectTransform, label, fontSize, textCol, TextAnchor.MiddleCenter, FontStyle.Bold);
            StretchFill(txt.rectTransform, 3f);
            return (btn, txt);
        }

        private static void SetupButtonColors(Button btn)
        {
            var cb = btn.colors;
            cb.normalColor = Color.white;
            cb.highlightedColor = new Color(0.99f, 0.96f, 0.89f, 1f);
            cb.pressedColor = new Color(0.86f, 0.82f, 0.74f, 1f);
            cb.selectedColor = Color.white;
            cb.fadeDuration = 0.08f;
            btn.colors = cb;
        }

        private static void SetRect(RectTransform rt, Vector2 anchorMin, Vector2 anchorMax, Vector2 pivot, Vector2 pos, Vector2 size)
        {
            rt.anchorMin = anchorMin;
            rt.anchorMax = anchorMax;
            rt.pivot = pivot;
            rt.anchoredPosition = pos;
            rt.sizeDelta = size;
        }

        private static void StretchFill(RectTransform rt, float pad)
        {
            rt.anchorMin = Vector2.zero;
            rt.anchorMax = Vector2.one;
            rt.offsetMin = new Vector2(pad, pad);
            rt.offsetMax = new Vector2(-pad, -pad);
        }

        // =====================================================================
        // 中文状态文案映射
        // =====================================================================

        private static string GetUnitShortGlyph(UnitType unitType)
        {
            switch (unitType)
            {
                case UnitType.MingSpearman: return "枪";
                case UnitType.MingShieldGuard: return "盾";
                case UnitType.MingMatchlock: return "铳";
                case UnitType.MingCavalry: return "骑";
                case UnitType.LaterJinHeavyMelee: return "重";
                case UnitType.LaterJinCavalry: return "骑";
                default: return "弓";
            }
        }

        private static Color GetOrderColor(OrderState order)
        {
            switch (order)
            {
                case OrderState.Steady: return ColSteady;
                case OrderState.Shaken: return ColShaken;
                case OrderState.Wavering: return ColWavering;
                default: return ColRouted;
            }
        }

        private static string GetOrderShort(OrderState order)
        {
            switch (order)
            {
                case OrderState.Steady: return "稳";
                case OrderState.Shaken: return "摇";
                case OrderState.Wavering: return "危";
                default: return "溃";
            }
        }

        private static string GetOrderFullLabel(OrderState order)
        {
            switch (order)
            {
                case OrderState.Steady: return "秩序稳定";
                case OrderState.Shaken: return "阵脚动摇";
                case OrderState.Wavering: return "濒临溃散";
                default: return "队形溃散";
            }
        }

        private static string GetFullCommandLabel(SquadCommand cmd)
        {
            switch (cmd)
            {
                case SquadCommand.HoldFormation: return "保持编队 · 守阵";
                case SquadCommand.Move: return "整队行进";
                case SquadCommand.Stop: return "原地驻止";
                case SquadCommand.Withdraw: return "沿通路撤离";
                default: return "待命";
            }
        }
    }
}
