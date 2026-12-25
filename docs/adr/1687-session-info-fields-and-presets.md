# ADR 1687: Form dili, tarayıcı bilgisi ve hazır sorular

Durum: Kabul edildi

## Bağlam

Anketler cinsiyet, form dili ve tarayıcı/cihaz bilgisini tekrar tekrar ister (issue #9). Dil ve cihaz bilgisi istemciden alınırsa güvenilir olmaz. Cihaz bilgisi ve cinsiyet kişisel veridir.

## Karar

- `core-fields/language` ve `core-fields/device` eklenir. Değerleri yönetilen ifadedir (`$form.locale`, `$link.device.*`). İstemcinin gönderdiği değer yok sayılır.
- Sunucu, oturum açılırken `User-Agent` başlığından tarayıcı, işletim sistemi ve cihaz türü adlarını çıkarır. Bunu yalnız formun ifadeleri `$link.device` kullanıyorsa yapar. Ham başlık ve sürüm numaraları saklanmaz.
- Bilgi oturumun `link_context` alanında durur. Silme ve saklama süresi işleri bu alanı zaten temizler, yeni migration gerekmez.
- `device` alanı `sensitive` başlar ve öntanımlı görünümü `notice` olur: katılımcı etiketi ve yardım metnini görür. Alan tümüyle gizlenebilir.
- Alan tipi `presets` bildirebilir. Palet her birini ayrı öğe olarak gösterir, eklenen düğüm sıradan bir alandır. Cinsiyet sorusu `radio` tipinin hazır ayarıdır ve `sensitive` başlar.
- Onay uyarısı için yeni kural yazılmaz. `core-lints.missing-consent` hassas alanlarda yayından önce uyarır, bilgilendirme alanın yardım metnine yazılır.

## Sonuçlar

- Hassas alanlar dışa aktarmaya, PDF'e ve yanıt dağılımına girmez. Cinsiyeti raporlamak isteyen tasarımcı alanın hassas ayarını kapatır.
- Form dili kişisel veri sayılmaz. Gizlense de dışa aktarılır ve `submissions:export` izni ister.
- Bilgi, formu açan cihaza aittir. Taslak başka cihazda sürdürülürse değişmez. iPadOS masaüstü kipinde macOS olarak görünür.
