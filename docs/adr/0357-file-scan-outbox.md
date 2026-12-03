# ADR 0357 — Özel dosya tarama işi

Durum: Kabul edildi

## Bağlam

Taramadan geçecek dosya önce doğrulanmış özel kopyasıyla saklanır. Karantina, farklı eklenti kurallarından da kaynaklanabilir. Tarama sürerken dosyanın sahibi gönderi olabilir.

## Karar

Kurulumda tarama etkinse, `file.beforeAccept` sonucu kabul olan yeni dosya `quarantined` ve `scan.state=pending` olarak yazılır. Aynı işlem `file.scan_requested` olayını ekler. Çekirdek tüketici bu işaretli dosyanın kendi deposundaki güncel baytlarını tarar. Boyut ve SHA-256, kayıtlı değerlerle doğrulanır. Çekirdek migration, tenant RLS kapsamındaki uygulama rolüne mevcut `scan` sütununu güncelleme yetkisi verir.

Sonuçta durum ve `scan` kaydı, bekleyen aynı dosyanın doğrulanan baytlarına koşullu güncellenir. Sonuç olayı güncellemede dönen mevcut sahibi taşır. Tarama bekleyen imza veya çizim, önceki referansı korur. Yeni dosya temiz çıkınca eski dosyanın hâlâ aynı oturum ve alana ait olduğu doğrulanır ve değiştirme aynı işlemde tamamlanır. Tutarsızlık veya tarama hatası işin yeniden denenmesini sağlar. Gönderi zaman çizelgesi, gönderi kayıt modeli eklendiğinde bu sahiplikle bağlanır.

## Sonuçlar

Karantinadan çıkarma açık tarama işareti ile eksiksiz ve doğrulanmış temiz sonuç gerektirir. Olay işlemi terminal dosya durumunu ve olay kaydını birlikte saklar.
