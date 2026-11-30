# 0069 — Sunucu modları ve sıralı kapanış

Durum: Kabul edildi

## Bağlam

HTTP işlemleri, outbox worker'ı ve eklenti işleri aynı kernel ile altyapıyı kullanır. Bağlantı dinleyicisi, bağımlılıkları hazır bir kernel ile doğrulanabilir.

## Karar

Hono Node adaptörü HTTP modlarında uygulamayı Node HTTP dinleyicisine bağlar. Worker modları kernel'in eklenti işleri ile outbox worker'ını başlatır. Tek kapanış işlemi HTTP bağlantılarını en fazla 30 saniye bekler, ardından worker, kernel ve altyapıyı temizler. İşlem açılış hatasını ve temizlik hatalarını birlikte korur.

## Sonuçlar

Mevcut HTTP istekleri kernel durmadan tamamlanabilir. Kısmi açılış hata verdiğinde, daha önce alınmış kaynaklar kapanır. Konfigürasyon yükleme ve üretim altyapısının kurulumu P1-T16 kapsamındadır.
