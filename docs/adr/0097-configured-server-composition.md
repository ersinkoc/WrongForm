# 0097 — Doğrulanmış ayarlarla sunucu bileşimi

Durum: Kabul edildi

## Bağlam

HTTP, kimlik ve worker bileşenleri bağımsız geliştirildi. CLI ve paketlemeye ortak bir süreç girişinin gerekmesi, altyapı bağlantılarının ve rota seçimlerinin tek yerde birleştirilmesini gerektirir.

## Karar

Sunucu, doğrulanacak ayar nesnesini ve uygulama, platform ve kurulum bağlantılarıyla kuyruk adaptörünü alır. Kurulum bağlantısı migration'ları uygular. HTTP modları yönetim dağıtımını ve çekirdek rotaları, worker modları eklenti işlerini ve outbox'ı başlatır. Başlangıçta açılmış kaynakların sahipliği kapanış mekanizmasına devredilir.

API ve worker aynı davet aboneliğini kaydeder. Bildirim cephesi bulunmadığında yeni davet oluşturulamaz. Mevcut davet teslimi kalıcı yeniden deneme durumuna geçer. Hazır olma kontrolleri Postgres, migration defteri ve yapılandırılmış çekirdek eklenti durumlarını kullanır.

## Sonuçlar

Tek giriş bağımsız API ve worker süreç düzenini ve birleşik modu destekler. Dosya ve ortam ayarı yükleme, SMTP sağlayıcısı ve dağıtım komutları ilgili faz görevlerinde tamamlanır.
