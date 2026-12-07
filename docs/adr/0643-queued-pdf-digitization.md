# ADR 0643 — PDF dijitalleştirme işini özel kuyrukta çalıştır

Durum: Kabul edildi

## Bağlam

Çok sayfalı PDF çıkarımı tarayıcı bağlantısından daha uzun sürebilir. Bağlantı koparsa kullanıcı işin ilerlemesini yeniden görebilmelidir.

## Karar

Kuruluş, çalışma alanı, temiz kaynak ve başlatan kimlik iş kaydına bağlanır. PostgreSQL outbox aynı işlemde kuyruk isteğini yazar. Deneme kimliği eski yürütmenin ilerleme ve sonuç yazımını engeller. İlerleme artan revizyonla saklanır. API her okumada iş sahibi ve güncel izinleri doğrular.

## Sonuçlar

Tarayıcının kapanması işi kesmez. Başarılı kayıt doğrulanan form önerisini ve yerleşim kökenlerini taşır. Ham PDF ve görseller mevcut özel kaynak akışında kalır.
