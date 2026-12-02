# ADR 0305 — Form detayında paylaşım paneli

Durum: Kabul edildi

## Bağlam

Düzenleyici, bir formun adresini yayınladıktan sonra hızlıca kopyalamalı, QR ile paylaşmalı ve sınırlı bağlantıların durumunu görebilmelidir.

## Karar

Form detayındaki Paylaş düğmesi çalışma alanında bağlantı yönetme izni olanlara açılır. Başarılı yayından sonra editördeki Paylaş eylemi aynı paneli açar. Panel public adresi, bağlantı durumunu ve kullanım sayısını gösterir. Sınırlı adresler tek kullanımlık, kişiye özel veya süreli oluşturulur.

Tokenlı adres ve QR yalnız oluşturma sonucunda, açık dialog belleğinde tutulur. Token tekrar verilmediğinde satır ekranda görünür. İptal ayrı onay ister. Güncelleme ilk okunan ETag'i kullanır ve çakışma yeniden yüklemeyle çözülür.

## Sonuçlar

Kopyalama çalışmazsa adres seçili metin olarak kullanılabilir. QR tarayıcıda hesaplanır. Tarihler giriş yapan kişinin tarayıcı saat diliminde gösterilir ve sunucuya UTC gönderilir.
