'use strict';

// Listes de mots maison (noms communs, sans marques). Un mot par entrée, sans espace.
const FR = `avion abeille aiguille ambulance ange anneau araignée arbre arc argent armée assiette astronaute avocat
bague baleine balle ballon banane banque barbe bateau batterie bébé bouteille bouton bougie boxe bras brosse bureau
cabane cactus café cage caméra canard canne capitaine carotte carte casque casserole ceinture cercle cerise chaîne
chaise champ chance chapeau char chat château chef chemin cheminée chêne cheval chien chocolat ciel cinéma cirque
ciseaux citron clé cloche clown cochon code cœur coffre colle collier comète coq corde corne costume coton couronne
couteau crabe craie crayon crème croix cuisine cuivre dame danse dauphin désert diamant dinosaure docteur doigt dragon
drapeau eau échelle éclair école écran éléphant enveloppe épée épine escalier espion étoile fantôme farine fée fenêtre
fer ferme feu feuille fil flèche fleur flûte forêt fourchette fraise fromage fusée gant garage gâteau géant girafe glace
gomme gorille goutte grenouille grille guerre guitare hélicoptère herbe hibou hiver hôpital hôtel huile île jardin jeu
jour journal jupe lait lame lampe lance lapin laser lettre lien lion lit livre loup lune lunettes machine main maison
marché marteau masque match mer miel miroir mode moine montagne montre moteur mouche moulin mur musée nain neige nez nid
nœud note nuage nuit œil œuf oiseau ombre opéra or orage orange oreille os ours page paille palais panneau papier
papillon parachute parc patte peintre pêche perle phare piano pied pierre pile pilote pingouin pirate piscine piste
plage plante plat plume pneu poche poêle poison poisson pôle pomme pompe pont porte poste poule poupée prince prison puce
pyramide queue radio raisin rat règle reine requin restaurant rideau robe robot roche roi rose roue ruban sable sac
saison salle sapin satellite saut savon scène sel serpent siège sirène ski soldat soleil sorcière soupe souris stade
stylo sucre table tableau tache talon tambour tapis taxi téléphone temple tempête temps tente terre tête thé tigre timbre
toile toit tomate tonnerre tortue tour train trésor triangle trompette tube tuyau univers usine vache vague vampire vent
ventre verre veste vin violon vis voile voiture volcan wagon zèbre zéro`;

const AR = `أسد نمر فيل زرافة حصان جمل قط كلب فأر أرنب ذئب ثعلب دب قرد غزال تمساح ثعبان سلحفاة ضفدع سمكة حوت دلفين قرش
أخطبوط سرطان نحلة نملة فراشة عنكبوت بعوضة نسر صقر بومة حمامة ديك دجاجة بطة طاووس ببغاء غراب خروف بقرة حمار ماعز
خفاش نعامة قنفذ سنجاب
قمر شمس نجم سماء سحابة مطر ثلج رعد برق ريح عاصفة بركان جبل صحراء واحة بحر نهر بحيرة شلال جزيرة شاطئ رمل صخرة كهف
غابة شجرة نخلة وردة زهرة ورقة عشب شوكة نيزك كوكب فضاء
تفاحة موزة برتقالة ليمون عنب تمر زيتون رمان بطيخ فراولة طماطم جزر بصل ثوم خبز جبن عسل حليب شاي قهوة سكر ملح زيت
كعكة شوكولاتة
بيت باب نافذة سقف جدار درج مفتاح قفل سرير كرسي طاولة مصباح شمعة مرآة ساعة هاتف تلفاز حاسوب كتاب قلم رسالة ظرف طابع
صندوق كنز حقيبة مظلة مقص إبرة خيط حبل سلسلة جرس إطار عجلة محرك بطارية شاشة كاميرا ميزان مكنسة دلو سلم صحن كوب
ملعقة سكين قدر فرن ثلاجة صابون فرشاة مشط منشفة وسادة بطانية سجادة ستارة
سيارة قطار طائرة سفينة قارب دراجة حافلة صاروخ مروحية غواصة جسر طريق نفق محطة مطار ميناء منارة
ملك ملكة أمير أميرة فارس جندي قائد جاسوس لص شرطي طبيب معلم طالب فلاح صياد بحار طيار رسام مغني ساحر شبح عملاق قزم
تنين روبوت
قلعة قصر برج هرم مسجد مدرسة مستشفى سوق متحف سجن مصنع مطعم فندق ملعب حديقة مزرعة خيمة
ذهب فضة حديد نحاس ماس لؤلؤة زجاج خشب حجر قماش
رأس عين أذن أنف فم سن يد إصبع قدم قلب عظم شعر لحية ظل
كرة لعبة طبل عود ناي كمان بيانو غيتار
سيف درع رمح قوس سهم مدفع دبابة
تاج خاتم قلادة قبعة حذاء قميص فستان حزام نظارة قناع
نار ماء هواء تراب ضوء ليل نهار شتاء صيف ربيع خريف
خريطة بوصلة علم نقود بنك جريدة صورة لوحة مسرح سينما سيرك رقص`;

const split = (s) => [...new Set(s.split(/\s+/).filter(Boolean))];
const WORDS = { fr: split(FR), ar: split(AR) };

module.exports = { WORDS };
