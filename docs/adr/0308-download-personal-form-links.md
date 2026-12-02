# ADR 0308 — Toplu bağlantı içe aktarma ve indirme

Durum: Kabul edildi

## Bağlam

Düzenleyici, bir alıcı dosyasını yükleyip ilk yanıtta üretilen adresleri paylaşabilmelidir.

## Karar

Formun Paylaş panelinden CSV veya JSON dosyası seçilir. E-posta seçimi varsayılan olarak kapalıdır. Sonuçta satır başına teslim durumu gösterilir ve ilk adresler tarayıcı belleğinde tutulur. JSON dosyası bir alıcı dizisidir. CSV dosyası `email` ve isteğe bağlı `name` başlığı taşır.

İndirilen UTF-8 CSV `email,name,url,delivery` sütunlarını içerir. Alanlar RFC 4180 ile alıntılanır. Hesap tablosunda formül olarak açılabilecek hücreler metin olarak işaretlenir. İndirme başlayınca geçici nesne adresi iptal edilir.

## Sonuçlar

Düzenleyici dosyayı açık sonuç ekranından indirir. Başarısız e-posta teslimi de çıktıda görünür. Dialog kapatıldığında ilk adresler uygulama belleğinden çıkar.
