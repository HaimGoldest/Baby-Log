export default class BabyInfoStrings {
  public static readonly BABY_UID = 'קוד תינוק';
  public static readonly BABY_UID_HINT = 'לשיתוף התינוק בין משתמשים שונים';
  public static readonly COPY_UID = 'העתקת קוד התינוק';
  public static readonly UID_COPIED = 'קוד התינוק הועתק';

  public static readonly BABY_BIRTH_DATE = 'תאריך לידה';
  public static readonly BABY_GENDER = 'מין';
  public static readonly MALE = 'זכר';
  public static readonly FEMALE = 'נקבה';

  public static readonly BABY_IMAGE = 'תמונת התינוק';
  public static readonly CHANGE_IMAGE = 'שינוי תמונה';
  public static readonly IMAGE_UPDATED = 'התמונה עודכנה';
  public static readonly IMAGE_UPDATE_FAILED = 'עדכון התמונה נכשל. נסו שוב.';

  // For the baby's last user: the button, and the dialog it opens.
  public static readonly DELETE_BABY = 'מחיקת תינוק';
  public static readonly DELETE_MESSAGE =
    'כל האירועים, המדידות, אבני הדרך והתמונה יימחקו לצמיתות. לא ניתן לבטל פעולה זו.';
  public static readonly DELETE_CONFIRM = 'מחיקה לצמיתות';

  // The same while other users share the baby: only this user's access ends.
  public static readonly LEAVE_BABY = 'הסרת תינוק';
  public static readonly LEAVE_TITLE = 'הסרת תינוק מהחשבון';
  public static readonly LEAVE_MESSAGE =
    'הגישה שלכם תוסר, והמידע יישאר זמין לשאר המשתמשים. כדי להצטרף שוב תצטרכו את קוד התינוק.';
  public static readonly LEAVE_CONFIRM = 'הסרה';

  // Users linked to the baby (see BabyMembersService).
  public static readonly MEMBERS_TITLE = 'משתמשים עם גישה';
  public static readonly ME = '(אני)';
  public static readonly MEMBER_LOADING = 'בטעינה…';
  public static readonly MEMBER_UNAVAILABLE = 'פרטי המשתמש אינם זמינים';
  public static readonly MEMBERS_SOLO_HINT =
    'שתפו את קוד התינוק כדי לצרף בני משפחה';

  // Latest-measurements summary.
  public static readonly WEIGHT = 'משקל';
  public static readonly HEIGHT = 'גובה';
  public static readonly HEAD = 'היקף ראש';
  public static readonly KG = 'ק"ג';
  public static readonly CM = 'ס"מ';

  // Age phrase (see baby-age.ts); the unit words are in AgeStrings.
  public static readonly AGE_MALE = 'בן';
  public static readonly AGE_FEMALE = 'בת';
  public static readonly BORN_TODAY_MALE = 'נולד היום';
  public static readonly BORN_TODAY_FEMALE = 'נולדה היום';
}
