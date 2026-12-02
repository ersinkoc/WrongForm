# ADR 0355 — Kurulumda dosya depolaması seçimi

Durum: Kabul edildi

## Bağlam

Bir kurulum, yeni dosyalar için yerel depolama, S3 veya Azure Blob seçebilir. Var olan dosya ve devam eden aktarım, başladığı depoya bağlıdır.

## Karar

`storage.default` yeni yükleme ve form görselinin sürücüsüdür. Diğer yapılandırılmış sürücüler kayıtlı dosyaların okuma, devam ve mevcut temizlik işlemleri için kullanılabilir. Dosya kaydındaki `adapter` doğru sürücüyü seçer. Geçerli sürücü tanımına, tenant ve sahiplik kontrollerine uymayan kayda erişim verilmez.

S3 ve Azure, çekirdek kurulum paketleri üzerinden etkinleştirilir. Seçilmeyen ve yapılandırılmayan sağlayıcıyla bağlantı kurulmaz. Yanlış veya eksik etkin bulut ayarı kurulum hatasıdır. Azure bağlantı dizesi ve AWS kimlik bilgileri güvenilir kurulum ortamından alınır.

## Sonuçlar

Yeni dosyalar seçilen depoya yazılır. Önceki dosyalar, kaynak sürücü yapılandırması korunduğu sürece aynı kısa süreli WrongForm bağlantılarıyla erişilebilir. Seçim, nesneleri fiziksel olarak taşımaz.
