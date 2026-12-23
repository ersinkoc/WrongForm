# ADR 1676: Webhook portlarını kurulum listesiyle sınırla

Durum: Kabul edildi

## Bağlam

Kuruluşlar genel ağdaki bir adresin herhangi bir HTTPS portuna webhook tanımlayabiliyordu (ASVS 1.3.6). Proje sahibi 2026-12-23'te varsayılanın 443 olmasını ve kurulumun başka portlara izin verebilmesini onayladı.

## Karar

- `security.webhookPorts` izin verilen portların tam listesidir. Verilmezse yalnız 443 kullanılır.
- `security.webhookPrivateTargets` içindeki bir origin kendi portuyla çalışır, listeye ayrıca yazılmaz.
- Kural bağlantıdan önce worker'da uygulanır. API de yeni adresi ve etkinleştirmeyi `validation.webhook_port` ile reddeder, böylece kuruluş nedeni görür.
- Kuruluş yöneticisi listeyi değiştiremez.

## Sonuçlar

- Listede olmayan bir port kullanan mevcut webhook'ların teslimi başarısız olur. Yükseltme notu bu portların önceden eklenmesini ister.
- API ve worker aynı ayarı almalıdır. API'de eksik olan özel hedefin yeni kaydı reddedilir.
- Adresin yolu sınırlanmaz, çünkü alıcının yolunu kuruluş seçer.
