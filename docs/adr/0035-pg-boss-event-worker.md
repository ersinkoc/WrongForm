# 0035 — pg-boss event worker

Durum: Kabul edildi

## Bağlam

Bir süreçte outbox taraması, bekleyen tekrarlar ve çalışan tüketiciler birlikte başlatılıp kapatılmalıdır. Eklenti yenilemesi abone kümesini değiştirebilir.

## Karar

Worker abone kümesini ilk açılışta ve her tarama öncesinde okur. Kuyruk hazırlanıp worker başlatılınca yeni aboneye dağıtım yapılır. Yerel kapanış worker kaydını kapatır ve kuyruk satırlarını korur. Kuyruk adaptörü her işlem için tek job ve pg-boss iptal sinyali verir.

## Sonuçlar

Outbox ve tekrar taramalarından biri hata verirse diğeri ilerleyebilir. Altyapı hatası pg-boss'a sabit mesajla bildirilir.
