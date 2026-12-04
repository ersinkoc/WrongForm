# ADR 0477 — Belge işçisinin özel PDF hizmetine erişimi

Durum: Kabul edildi

## Bağlam

Belge işçisi HTML, özel varlıklar ve gerektiğinde PDF baytlarını ayrı renderer hizmetine iletir. Bağlantının hedefi kurulum yapılandırmasına aittir.

## Karar

Kurulum yöneticisi tek bir özel renderer origin'i ve gizli anahtarı tanımlar. Çekirdek, yalnız birinci parti `pdf-chromium` eklentisine bu hedefin `/pdf` ve `/rasterize` uçları için ayrı taşıma sunar. Hedef origin başlangıçta sabitlenir. Her bağlantı için DNS yanıtları özel adres aralıklarıyla denetlenir ve seçilen IP bağlantıya sabitlenir. Yönlendirme reddedilir. Eklenti yalnız etkin kuruluş bağlamında işlem yapabilir. İstemci girdileri ve kuruluş ayarları hedef seçemez.

Özel hedef HTTPS origin'idir. Compose iç ağındaki `http://renderer:3000` kurulum seçeneği aynı özel adres denetimini kullanır. Bearer anahtarını taşıma ekler. Yapılandırma, fiziksel bağlantı ayrıntıları ve sır eklentiye açılmaz. Yanıt boyutu sınırı, içerik türü ve başarılı PDF veya PNG biçimi denetlenir.

## Sonuçlar

Yalnız bu PDF servisine yönelik özel ağ yetkisi onaylandı. Sağlayıcı kaydı ve kuruluş etkinliği denetimleri taşıma kararından bağımsızdır.
