export default class PushNotificationsPanelStrings {
  public static readonly SECTION = 'התראות';
  public static readonly TOGGLE_LABEL = 'קבלת התראות במכשיר זה';
  public static readonly HINT =
    'תקבלו התראה כשבני משפחה אחרים מוסיפים, עורכים או מוחקים אירוע, מדידה או אבן דרך. ההגדרה חלה רק על המכשיר הזה.';
  public static readonly BUSY = 'מעדכן את ההתראות';

  /** The panel's summary pill, one per status. */
  public static readonly STATUS_ON = 'פעיל';
  public static readonly STATUS_OFF = 'כבוי';
  public static readonly STATUS_DENIED = 'חסום';
  public static readonly STATUS_UNSUPPORTED = 'לא נתמך';
  public static readonly STATUS_INSTALL = 'דורש התקנה';
  public static readonly STATUS_UNAVAILABLE = 'לא זמין';

  public static readonly DENIED_TITLE = 'ההתראות חסומות';
  public static readonly DENIED_MESSAGE =
    'התראות מהאפליקציה חסומות בהגדרות הדפדפן או המכשיר. כדי לקבל התראות, יש לאפשר אותן שם ולחזור לכאן.';

  public static readonly INSTALL_TITLE = 'נדרשת התקנה';
  public static readonly INSTALL_MESSAGE =
    'לקבלת התראות באייפון, יש להוסיף את האפליקציה למסך הבית: בתפריט השיתוף בוחרים בהוספה למסך הבית, ופותחים את האפליקציה משם.';

  public static readonly UNSUPPORTED_TITLE = 'הדפדפן לא תומך בהתראות';
  public static readonly UNSUPPORTED_MESSAGE =
    'אפשר לקבל התראות בדפדפן אחר, או בגרסה עדכנית יותר של הדפדפן הזה.';

  public static readonly UNAVAILABLE_TITLE = 'התראות לא זמינות כאן';
  public static readonly UNAVAILABLE_MESSAGE =
    'ההתראות פועלות רק באפליקציה שפורסמה, ולא בסביבת הפיתוח.';

  public static readonly ENABLE_FAILED =
    'הפעלת ההתראות נכשלה. בדקו את החיבור לרשת ונסו שוב.';
}
