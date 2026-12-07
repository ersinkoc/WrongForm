# ADR 0602 — Yanıt toplamalarında kapsam ve ifşa sınırları

Durum: Kabul edildi

## Bağlam

Yanıt sayıları ve özet metrikler yalnız formun izinli kapsamına ait olmalıdır. Her metin değeri veya sonlu görünen kategori, yapay zekâya aktarılabilecek bir grup etiketi değildir.

## Karar

Kuruluş, form ve çalışma alanı kapsamını sunucu belirler. Silinmiş ve anonimleştirilmiş yanıtlar dışlanır. Form alanı kullanan plan güncel yayına bağlanır. Yalnız güncel eklentinin kayıtlı alanı değerlendirilir. Hassas, kişisel veya analitikten hariç alanlar, yanıtlama sırası, atanan üye ve serbest metin katalog dışında kalır.

Durum ve statik tekli seçim değerleri yayımlanmış seçeneklerle eşleştirilir. Sonuca yalnız tanımlı etiket gelir. Bilinmeyen değer boş sayılır. Dinamik seçenekler ve çoklu seçim ilk kapsama alınmaz. Boolean ve UTC tarih dilimleri boyut olabilir. Sayısal form alanları metrik ve filtre için kullanılır. Sıralamadan ve satır sınırından önce 1–2 kayıtlı grupların etiketi ve değerleri çıkarılır. Sonuçta yalnız `suppressed` işareti kalır. Alan kullanan metriğin üçün altında geçerli katkısı varsa hücre boş kalır.

## Sonuçlar

Model toplu hücreleri ve izinli grup etiketlerini alır. Çalışma alanı yetkisi model çağrısından önce uygulamada doğrulanır. Eşiği kapatacak kuruluş ayarı bu sürümde açılmaz. Toplama, Faz 3 filtre derleyicisini kullanır ve sorgu süresi 5 saniyeyle sınırlıdır.
