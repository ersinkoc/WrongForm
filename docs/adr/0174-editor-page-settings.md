# 0174 — Sayfa başlığı ve açıklaması

Durum: Kabul edildi

## Bağlam

Düzenleyici yeni sayfa oluşturabiliyor. Sayfa başlığı ve açıklaması tasarımda, önizlemede ve ilerideki form doldurma ekranında aynı şemadan gelmelidir.

## Karar

Tasarımda etkin sayfanın ayarları Radix dialog ile açılır. Başlık ve açıklama formun varsayılan dilinde düzenlenir. Değişen metinler tek taslak işleminde kaydolur. Boş bırakılan metnin başka dilde çevirisi varsa varsayılan değer boş metin olarak kaydedilir. Tek dildeki boş metin şemadan kaldırılır.

Sayfa şeridi kayıtlı başlığı kullanır. Başlık bulunmadığında sayfa numarası gösterilir. Önizleme aynı başlığı ve açıklamayı renderer üzerinden okur.

## Sonuçlar

Sayfa ayarları taslak geçmişinden geri alınır. Diğer dil değerleri şemada korunur.
