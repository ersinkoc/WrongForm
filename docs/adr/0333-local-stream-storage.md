# ADR 0333 — Yerel dosya saklamayı akış üzerinden yap

Durum: Kabul edildi

## Bağlam

Yükleme sırasında tamamlanmış bir parça ile kayıtlı PostgreSQL konumu farklı anlarda kalıcılaşabilir. Açık dosyalar yalnız özel depolama kökünde bulunmalıdır.

## Karar

`storage-local`, SDK üzerinden kuruluma ait mutlak kök alan host sürücüsünü kaydeder. Sunucu dosya sistemini açar ve sürücü fabrikası yalnız hostun seçtiği çekirdek eklenti içinde görünür. Dosya anahtarı tenant, yıl, ay ve dosya kimliği biçimindedir. Alt dizinler özeldir ve sembolik bağlantılar izlenmez. Tam dosya yazımında geçici komşu dosya senkronlanır ve atomik yeniden adlandırılır.

Ekleme doğrulanmış, veritabanında kayıtlı aktarım konumuna yazılır. Disk onaylanan konumdan kısa ise hata döner. Konumdan sonraki onaylanmamış kuyruk atılır. Akış yarıda kalırsa onaylanmış önek korunur. Çağıran aynı yükleme konumunu PostgreSQL satır kilidiyle seri hâle getirir.

Okuma, son bayt dahil aralık destekler. Dosya erişimi ve zamanlanmış temizlik kendi sunucu görevlerinden karşılanır.

## Sonuçlar

Kesilen yazma, yeniden denemede onaylanmış veriyi çoğaltmaz. Adaptör dosyayı bütünüyle belleğe almaz.
